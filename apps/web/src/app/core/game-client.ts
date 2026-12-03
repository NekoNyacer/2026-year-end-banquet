import { Injectable, OnDestroy, computed, signal } from '@angular/core';
import {
  HEARTBEAT_MS,
  PROTOCOL_VERSION,
  type AnyView,
  type ClientMsg,
  type DisplayView,
  type DrawBy,
  type DrawInfo,
  type ErrorCode,
  type HostView,
  type PlayerView,
  type PublicWinner,
  type ServerMsg,
  type SpinInfo,
} from '@yearend/shared';
import { environment } from '../../environments/environment';

export type ConnState = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'stopped';

/** 目前（或最近一次）轉盤；開號後仍保留，讓轉盤能播放停下的動畫 */
export interface ReelSpin {
  info: SpinInfo;
  youAreStopper: boolean;
  /** 收到此轉盤資料時的 performance.now()；本機經過時間 = info.elapsedMs + (now - receivedAt) */
  receivedAt: number;
}

export interface LastDraw {
  spinId: string;
  seq: number;
  number: number;
  by: DrawBy;
  index?: number;
  stopperNickname?: string;
  receivedAt: number;
}

export interface ServerError {
  code: ErrorCode;
  message: string;
}

type HelloFactory = () => ClientMsg;

const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 10_000;
const REQUEST_TIMEOUT_MS = 8000;

let reqSeq = 0;
export function newReqId(): string {
  reqSeq = (reqSeq + 1) % 1_000_000;
  return `${Date.now().toString(36)}-${reqSeq}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * 賓果 WebSocket 客戶端（每個頁面各自 provide，離開頁面即斷線）。
 * - 重連：指數退避 + 隨機抖動，1 秒起、上限 10 秒（規格 §5.9）
 * - 心跳：每 25 秒 ping
 * - draw.seq 缺號 → 送 resync 取完整 state
 */
@Injectable()
export class GameClient implements OnDestroy {
  readonly conn = signal<ConnState>('idle');
  /** 斷線開始時間（Date.now()），連上時為 null */
  readonly offlineSince = signal<number | null>(null);
  readonly view = signal<AnyView | null>(null);
  readonly spin = signal<ReelSpin | null>(null);
  readonly lastDraw = signal<LastDraw | null>(null);
  /** 不可自動恢復的錯誤（版本不符、主持人密碼錯誤被鎖定等） */
  readonly fatal = signal<ServerError | null>(null);
  /** 最近一次一般錯誤（顯示用） */
  readonly lastError = signal<ServerError | null>(null);

  readonly playerView = computed(() => {
    const v = this.view();
    return v?.role === 'player' ? v : null;
  });
  readonly hostView = computed(() => {
    const v = this.view();
    return v?.role === 'host' ? v : null;
  });
  readonly displayView = computed(() => {
    const v = this.view();
    return v?.role === 'display' ? v : null;
  });

  /** player 收到 welcome 時呼叫（保存 token） */
  onWelcome: ((token: string, playerId: string) => void) | null = null;
  /** 收到 NEED_REGISTER / BAD_TOKEN / BAD_NICKNAME / SERVER_FULL 等需要使用者處理的錯誤 */
  onAuthError: ((err: ServerError) => void) | null = null;

  private ws: WebSocket | null = null;
  private hello: HelloFactory | null = null;
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private readonly pending = new Map<string, { resolve: (m: ServerMsg) => void; reject: (e: ServerError) => void; timer: ReturnType<typeof setTimeout> }>();

  start(hello: HelloFactory): void {
    this.hello = hello;
    this.fatal.set(null);
    this.attempt = 0;
    this.open();
  }

  stop(): void {
    this.hello = null;
    clearTimeout(this.reconnectTimer);
    clearInterval(this.pingTimer);
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = null;
      ws.close(1000);
    }
    this.conn.set('stopped');
  }

  send(msg: ClientMsg): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  /** 送出帶 reqId 的訊息並等待對應回覆（claimResult / hostResult / error） */
  request(build: (reqId: string) => ClientMsg): Promise<ServerMsg> {
    const reqId = newReqId();
    return new Promise((resolve, reject) => {
      if (!this.send(build(reqId))) {
        reject({ code: 'INTERNAL', message: '尚未連線，請稍後再試' } satisfies ServerError);
        return;
      }
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        reject({ code: 'INTERNAL', message: '伺服器沒有回應，請稍後再試' } satisfies ServerError);
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(reqId, { resolve, reject, timer });
    });
  }

  resync(): void {
    this.send({ t: 'resync' });
  }

  ngOnDestroy(): void {
    this.stop();
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
  }

  /* ───────────── 連線管理 ───────────── */

  private open(): void {
    if (!this.hello) return;
    this.conn.set(this.attempt === 0 ? 'connecting' : 'reconnecting');
    let ws: WebSocket;
    try {
      ws = new WebSocket(environment.gameWsUrl);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (!this.hello) return;
      ws.send(JSON.stringify(this.hello()));
    };
    ws.onmessage = (ev) => {
      let msg: ServerMsg;
      try {
        msg = JSON.parse(String(ev.data)) as ServerMsg;
      } catch {
        return;
      }
      this.handle(msg);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      clearInterval(this.pingTimer);
      if (this.offlineSince() === null) this.offlineSince.set(Date.now());
      for (const [id, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject({ code: 'INTERNAL', message: '連線中斷，請稍後再試' });
        this.pending.delete(id);
      }
      if (this.hello && !this.fatal()) this.scheduleReconnect();
      else this.conn.set('stopped');
    };
  }

  private scheduleReconnect(): void {
    this.conn.set('reconnecting');
    if (this.offlineSince() === null) this.offlineSince.set(Date.now());
    const cap = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** this.attempt);
    const delay = cap / 2 + Math.random() * (cap / 2);
    this.attempt++;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.open(), delay);
  }

  private onConnected(): void {
    this.attempt = 0;
    this.conn.set('open');
    this.offlineSince.set(null);
    clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => this.send({ t: 'ping' }), HEARTBEAT_MS);
  }

  /* ───────────── 訊息處理 ───────────── */

  private handle(msg: ServerMsg): void {
    switch (msg.t) {
      case 'welcome':
        this.onConnected();
        if (msg.role === 'player') this.onWelcome?.(msg.token, msg.playerId);
        this.applyState(msg.state);
        return;
      case 'state':
        this.applyState(msg.state);
        return;
      case 'spin':
        this.onSpin(msg);
        return;
      case 'draw':
        this.onDraw(msg);
        return;
      case 'winner':
        this.onWinner(msg.winner);
        return;
      case 'roundClosed':
        this.onRoundClosed(msg.roundId, msg.reason, msg.winners);
        return;
      case 'claimResult':
      case 'hostResult':
        this.settle(msg.reqId, msg);
        return;
      case 'error':
        this.onError(msg);
        return;
      case 'pong':
        return;
    }
  }

  private settle(reqId: string, msg: ServerMsg): void {
    const p = this.pending.get(reqId);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(reqId);
    p.resolve(msg);
  }

  private onError(msg: Extract<ServerMsg, { t: 'error' }>): void {
    const err: ServerError = { code: msg.code, message: msg.message };
    if (msg.reqId) {
      const p = this.pending.get(msg.reqId);
      if (p) {
        clearTimeout(p.timer);
        this.pending.delete(msg.reqId);
        p.reject(err);
        return;
      }
    }
    switch (msg.code) {
      case 'NEED_REGISTER':
      case 'BAD_TOKEN':
      case 'BAD_NICKNAME':
      case 'SERVER_FULL':
        this.hello = null; // 等使用者重新輸入，不自動重連
        this.onAuthError?.(err);
        return;
      case 'BAD_VERSION':
      case 'LOCKED':
      case 'FORBIDDEN':
        this.fatal.set(err);
        this.hello = null;
        return;
      default:
        this.lastError.set(err);
    }
  }

  /** 完整同步：若轉盤是同一個 spinId，保留本機計時基準，避免動畫跳動 */
  private applyState(state: AnyView): void {
    const cur = this.spin();
    const s = state.spin;
    if (s) {
      const youAreStopper = state.role === 'player' && 'youAreStopper' in s ? Boolean(s.youAreStopper) : false;
      if (!cur || cur.info.spinId !== s.spinId) {
        this.spin.set({ info: stripStopper(s), youAreStopper, receivedAt: performance.now() });
      } else if (cur.youAreStopper !== youAreStopper) {
        this.spin.set({ ...cur, youAreStopper });
      }
    } else if (cur && this.lastDraw()?.spinId !== cur.info.spinId) {
      // 轉盤被取消（暫停或回合結束），沒有對應的開號
      this.spin.set(null);
    }
    this.view.set(state);
  }

  private onSpin(msg: Extract<ServerMsg, { t: 'spin' }>): void {
    const { t: _t, youAreStopper, ...info } = msg;
    this.spin.set({ info, youAreStopper, receivedAt: performance.now() });
    const v = this.view();
    if (!v) return;
    if (v.role === 'player') this.view.set({ ...v, spin: { ...info, youAreStopper } });
    else this.view.set({ ...v, spin: info } as DisplayView | HostView);
  }

  private onDraw(msg: Extract<ServerMsg, { t: 'draw' }>): void {
    const v = this.view();
    if (!v) return;
    if (msg.seq <= v.lastSeq) return; // 重複
    if (msg.seq !== v.lastSeq + 1) {
      this.resync(); // 缺號
      return;
    }
    const draw: LastDraw = {
      spinId: msg.spinId,
      seq: msg.seq,
      number: msg.number,
      by: msg.by,
      receivedAt: performance.now(),
      ...(msg.index !== undefined ? { index: msg.index } : {}),
      ...(msg.stopperNickname ? { stopperNickname: msg.stopperNickname } : {}),
    };
    this.lastDraw.set(draw);
    const drawn = [...v.drawn, msg.number];
    if (v.role === 'player') {
      this.view.set({ ...v, drawn, lastSeq: msg.seq, spin: null } satisfies PlayerView);
    } else {
      const info: DrawInfo = { seq: msg.seq, number: msg.number, by: msg.by };
      if (msg.stopperNickname) info.stopperNickname = msg.stopperNickname;
      const recent = [info, ...v.recent].slice(0, 10);
      this.view.set({ ...v, drawn, lastSeq: msg.seq, spin: null, recent } as DisplayView | HostView);
    }
  }

  private onWinner(w: PublicWinner): void {
    const v = this.view();
    if (!v || v.role === 'host' || !v.round || v.round.id !== w.roundId) return;
    if (v.winners.some((x) => x.rank === w.rank)) return;
    this.view.set({ ...v, winners: [...v.winners, w], round: { ...v.round, winnersCount: v.round.winnersCount + 1 } });
  }

  private onRoundClosed(roundId: string, reason: Extract<ServerMsg, { t: 'roundClosed' }>['reason'], winners: PublicWinner[]): void {
    const v = this.view();
    if (!v || !v.round || v.round.id !== roundId) return;
    const round = { ...v.round, status: 'CLOSED' as const, paused: false, closedReason: reason, winnersCount: winners.length };
    if (v.role === 'host') this.view.set({ ...v, round, spin: null, phase: v.phase === 'ended' ? 'ended' : 'waiting' });
    else this.view.set({ ...v, round, winners, spin: null, phase: v.phase === 'ended' ? 'ended' : 'waiting' });
    const cur = this.spin();
    if (cur && this.lastDraw()?.spinId !== cur.info.spinId) this.spin.set(null);
  }
}

function stripStopper(s: SpinInfo & { youAreStopper?: boolean }): SpinInfo {
  const { youAreStopper: _y, ...info } = s;
  return info;
}

/** 依目前協定版本產生 hello */
export const PROTOCOL = PROTOCOL_VERSION;
