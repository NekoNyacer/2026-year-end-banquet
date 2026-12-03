import { randomInt } from 'node:crypto';
import { STATUS_CODES, createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { BingoEngine, EngineError, type DrawOutcome, type EngineDeps, type RoundResult } from '@yearend/game-engine';
import { MAX_CLIENT_MSG_BYTES, PROTOCOL_VERSION, stopToleranceMs } from '@yearend/shared';
import type { ClientMsg, ErrorCode, HostCmd, HostWinner, PublicWinner, ServerMsg } from '@yearend/shared';
import { parseClientMsg } from '@yearend/shared/schemas';
import { normalizeOrigin, type ServerConfig } from './config';
import { errorFields, type Logger } from './log';
import { Store, type ClaimRow, type DrawRow } from './store';
import { Lru, TokenBucket, safeEqual, sha256Hex } from './util';

/** 連線的待送資料超過此值就跳過本次廣播（客戶端發現缺號會 resync） */
const MAX_BUFFERED_BYTES = 1 << 20;
/** ws 層 payload 上限（超過直接斷線）；介於 4KB 與此值之間回 TOO_LARGE */
const HARD_MAX_PAYLOAD = 16 * 1024;
const HELLO_TIMEOUT_MS = 10_000;
const MAX_AUTH_FAILURES = 5;
const RTT_PING_INTERVAL_MS = 10_000;
const HOST_STATE_THROTTLE_MS = 250;
const DISPLAY_ONLINE_THROTTLE_MS = 3_000;
const IDEMPOTENCY_CACHE_SIZE = 5_000;
/** 被限速丟棄的訊息在 10 秒內超過此數 → 斷線 */
const RATE_DROP_LIMIT = 50;
const RATE_DROP_WINDOW_MS = 10_000;
const HOST_RATE_MULTIPLIER = 4;
const STATS_LOG_INTERVAL_MS = 60_000;
const CLOSE_POLICY = 1008;
const CLOSE_RESTART = 1012;

type Role = 'player' | 'host' | 'display';

interface Conn {
  id: number;
  ws: WebSocket;
  role: Role | null;
  playerId: string | null;
  bucket: TokenBucket;
  dropped: number;
  droppedWindowStart: number;
  lastRateErrorAt: number;
  /** 最後一次收到任何訊息或 pong 的時間（判斷半開連線） */
  lastAliveAt: number;
  rttMs: number | null;
  /** 最近一次 stop 回報的畫面延遲（只用於日誌） */
  lastStopLagMs: number | null;
  pingSentAt: number | null;
  lastPingAt: number;
  authFailures: number;
  helloTimer: NodeJS.Timeout | null;
}

interface Handled {
  reply: ServerMsg | null;
  after?: () => void;
}

export interface GameServer {
  readonly port: number;
  readonly engine: BingoEngine;
  /** 立即把待寫入的變更存進 SQLite */
  flush(): void;
  close(): Promise<void>;
}

function toPublic(w: HostWinner): PublicWinner {
  const p: PublicWinner = { roundId: w.roundId, rank: w.rank, nickname: w.nickname };
  if (w.table !== undefined) p.table = w.table;
  return p;
}

function rawToBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

function rejectUpgrade(socket: Duplex, code: number): void {
  socket.write(`HTTP/1.1 ${code} ${STATUS_CODES[code] ?? ''}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

export async function startGameServer(cfg: ServerConfig, log: Logger): Promise<GameServer> {
  const s = new GameServerImpl(cfg, log);
  await s.listen();
  return s;
}

class GameServerImpl implements GameServer {
  readonly engine: BingoEngine;
  private readonly store: Store;
  private readonly http: HttpServer;
  private readonly wss: WebSocketServer;
  private readonly allowed: Set<string>;
  private readonly adminToken: string;
  private readonly startedAt = Date.now();

  private readonly conns = new Set<Conn>();
  private readonly playerConns = new Map<string, Set<Conn>>();
  private readonly hosts = new Set<Conn>();
  private readonly displays = new Set<Conn>();
  private readonly reqCache = new Lru<string, string | null>(IDEMPOTENCY_CACHE_SIZE);
  private connSeq = 0;

  private dirty = false;
  private pendingDraws: DrawRow[] = [];
  private pendingClaims: ClaimRow[] = [];
  private persistTimer: NodeJS.Timeout | null = null;
  private hostTimer: NodeJS.Timeout | null = null;
  private displayTimer: NodeJS.Timeout | null = null;
  private lastDisplayOnline = -1;
  private readonly intervals: NodeJS.Timeout[] = [];
  private skippedSends = 0;
  private closed = false;
  private storeClosed = false;

  constructor(
    private readonly cfg: ServerConfig,
    private readonly log: Logger,
  ) {
    this.allowed = new Set(cfg.allowedOrigins.map(normalizeOrigin));
    this.adminToken = cfg.adminToken;
    this.store = new Store(cfg.dbPath);

    const deps: EngineDeps = {
      rng: { int: (max) => randomInt(max) },
      now: () => Date.now(),
      hash: sha256Hex,
    };
    const saved = this.store.loadSnapshot();
    if (saved) {
      // 快照損毀時直接丟錯停止啟動，絕不默默從空狀態開始（會讓所有玩家失去身分與卡片）
      this.engine = BingoEngine.restore(JSON.parse(saved.json), deps, cfg.engine);
      log.info('state restored', { snapshotAt: new Date(saved.at).toISOString(), phase: this.engine.phase() });
    } else {
      this.engine = new BingoEngine(deps, cfg.engine);
      log.info('fresh state');
    }

    this.http = createServer((req, res) => this.onHttp(req, res));
    this.wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: HARD_MAX_PAYLOAD });
    this.http.on('upgrade', (req, socket, head) => this.onUpgrade(req, socket, head));
    this.http.on('clientError', (_err, socket) => socket.destroy());
  }

  get port(): number {
    return (this.http.address() as AddressInfo).port;
  }

  listen(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.http.once('error', reject);
      this.http.listen(this.cfg.port, this.cfg.host, () => {
        this.http.off('error', reject);
        this.intervals.push(setInterval(() => this.tick(), this.cfg.tickMs));
        this.intervals.push(setInterval(() => this.sweep(), this.cfg.sweepMs));
        this.intervals.push(setInterval(() => this.logStats(), STATS_LOG_INTERVAL_MS));
        for (const t of this.intervals) t.unref();
        this.log.info('listening', { port: this.port, origins: [...this.allowed] });
        resolve();
      });
    });
  }

  /* ───────────── HTTP ───────────── */

  private onHttp(req: IncomingMessage, res: ServerResponse): void {
    const path = (req.url ?? '/').split('?')[0];
    const origin = req.headers.origin;
    const headers: Record<string, string> = { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' };
    if (path === '/status') {
      headers['Vary'] = 'Origin';
      if (origin && this.allowed.has(normalizeOrigin(origin))) headers['Access-Control-Allow-Origin'] = origin;
    }

    if (req.method === 'OPTIONS' && path === '/status') {
      res.writeHead(204, { ...headers, 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '600' });
      res.end();
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { ...headers, Allow: 'GET' });
      res.end();
      return;
    }
    const json = (code: number, body: unknown) => {
      res.writeHead(code, { ...headers, 'Content-Type': 'application/json; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify(body));
    };
    if (path === '/healthz') {
      json(200, { ok: true, uptimeSec: Math.round((Date.now() - this.startedAt) / 1000), connections: this.conns.size });
    } else if (path === '/status') {
      json(200, this.engine.status());
    } else {
      json(404, { error: 'not found' });
    }
  }

  private onUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    socket.on('error', () => socket.destroy());
    const path = (req.url ?? '').split('?')[0];
    if (path !== '/ws') return rejectUpgrade(socket, 404);
    const origin = req.headers.origin;
    if (!origin || !this.allowed.has(normalizeOrigin(origin))) {
      this.log.warn('upgrade rejected: origin', { origin: origin ?? null });
      return rejectUpgrade(socket, 403);
    }
    if (this.closed) return rejectUpgrade(socket, 503);
    this.wss.handleUpgrade(req, socket, head, (ws) => this.onConnection(ws));
  }

  /* ───────────── 連線 ───────────── */

  private onConnection(ws: WebSocket): void {
    const now = Date.now();
    const c: Conn = {
      id: ++this.connSeq,
      ws,
      role: null,
      playerId: null,
      bucket: new TokenBucket(this.cfg.rateLimit.perSecond, this.cfg.rateLimit.burst, now),
      dropped: 0,
      droppedWindowStart: now,
      lastRateErrorAt: 0,
      lastAliveAt: now,
      rttMs: null,
      lastStopLagMs: null,
      pingSentAt: null,
      lastPingAt: 0,
      authFailures: 0,
      helloTimer: null,
    };
    c.helloTimer = setTimeout(() => {
      if (c.role === null) ws.close(CLOSE_POLICY, 'hello timeout');
    }, HELLO_TIMEOUT_MS);
    this.conns.add(c);
    ws.on('message', (data, isBinary) => this.onMessage(c, data, isBinary));
    ws.on('pong', () => this.onPong(c));
    ws.on('close', () => this.onClose(c));
    ws.on('error', (e) => this.log.debug('ws error', { conn: c.id, error: e.message }));
  }

  private onPong(c: Conn): void {
    const now = Date.now();
    c.lastAliveAt = now;
    if (c.pingSentAt !== null) {
      const sample = now - c.pingSentAt;
      c.rttMs = c.rttMs === null ? sample : Math.round(c.rttMs * 0.7 + sample * 0.3);
      c.pingSentAt = null;
    }
  }

  private sendPing(c: Conn, now: number): void {
    if (c.ws.readyState !== WebSocket.OPEN) return;
    c.lastPingAt = now;
    c.pingSentAt = now;
    try {
      c.ws.ping();
    } catch {
      /* 連線正在關閉 */
    }
  }

  private onClose(c: Conn): void {
    if (c.helloTimer) clearTimeout(c.helloTimer);
    this.conns.delete(c);
    this.hosts.delete(c);
    this.displays.delete(c);
    if (c.role === 'player' && c.playerId) {
      const pid = c.playerId;
      const set = this.playerConns.get(pid);
      set?.delete(c);
      if (!set || set.size === 0) {
        this.playerConns.delete(pid);
        const wasStopper = this.engine.currentSpin()?.stopperId === pid;
        this.engine.disconnect(pid);
        if (wasStopper) this.persist(false);
      }
    }
    if (c.role) this.viewersChanged();
  }

  /** 心跳/逾時掃描：關閉半開連線、定期量 RTT */
  private sweep(): void {
    const now = Date.now();
    const idleLimit = this.cfg.heartbeatMs * 2;
    for (const c of this.conns) {
      if (now - c.lastAliveAt > idleLimit) {
        this.log.debug('idle connection closed', { conn: c.id });
        c.ws.terminate();
        continue;
      }
      if (c.role && now - c.lastPingAt >= RTT_PING_INTERVAL_MS) this.sendPing(c, now);
    }
  }

  private tick(): void {
    try {
      const d = this.engine.checkTimeout();
      if (d) {
        this.recordDraw(d);
        this.broadcastDraw(d);
      }
    } catch (e) {
      this.log.error('tick failed', errorFields(e));
    }
  }

  private logStats(): void {
    this.log.info('stats', {
      connections: this.conns.size,
      playersOnline: this.engine.onlineCount(),
      hosts: this.hosts.size,
      displays: this.displays.size,
      skippedSends: this.skippedSends,
      rssMb: Math.round(process.memoryUsage().rss / 1e6),
    });
    this.skippedSends = 0;
  }

  /* ───────────── 訊息 ───────────── */

  private allowRate(c: Conn, now: number): boolean {
    if (c.bucket.take(now)) return true;
    if (now - c.droppedWindowStart > RATE_DROP_WINDOW_MS) {
      c.droppedWindowStart = now;
      c.dropped = 0;
    }
    c.dropped++;
    if (c.dropped > RATE_DROP_LIMIT) {
      this.log.warn('connection closed: flooding', { conn: c.id, role: c.role });
      c.ws.close(CLOSE_POLICY, 'rate limited');
      return false;
    }
    if (now - c.lastRateErrorAt >= 1000) {
      c.lastRateErrorAt = now;
      this.sendMsg(c, { t: 'error', code: 'RATE_LIMITED', message: '操作太頻繁，請稍候再試' });
    }
    return false;
  }

  private onMessage(c: Conn, data: RawData, isBinary: boolean): void {
    const now = Date.now();
    c.lastAliveAt = now;
    if (!this.allowRate(c, now)) return;

    const buf = rawToBuffer(data);
    if (isBinary) return this.sendError(c, 'BAD_MESSAGE', '只接受文字訊息');
    if (buf.byteLength > MAX_CLIENT_MSG_BYTES) return this.sendError(c, 'TOO_LARGE', '訊息過大');
    const raw = buf.toString('utf8');
    const parsed = parseClientMsg(raw);
    if (!parsed.ok) {
      return this.sendError(c, this.isOtherVersionHello(raw) ? 'BAD_VERSION' : 'BAD_MESSAGE', parsedErrorMessage(raw));
    }
    const msg = parsed.msg;

    try {
      if (c.role === null) {
        if (msg.t !== 'hello') return this.sendError(c, 'NOT_HELLO', '請先送出 hello');
        return this.onHello(c, msg);
      }
      if (msg.t === 'hello') return this.sendError(c, 'INVALID_STATE', '此連線已完成 hello');
      if (c.role === 'player' && c.playerId) this.engine.touch(c.playerId);

      switch (msg.t) {
        case 'ping':
          return this.sendMsg(c, { t: 'pong' });
        case 'resync':
          return this.sendState(c);
        case 'claim':
          if (c.role !== 'player') return this.sendError(c, 'FORBIDDEN', '只有玩家可以提交', msg.reqId);
          return this.onClaim(c, msg.reqId);
        case 'stop':
          if (c.role !== 'player') return this.sendError(c, 'FORBIDDEN', '只有玩家可以按停', msg.reqId);
          return this.onStop(c, msg);
        case 'host':
          if (c.role !== 'host') return this.sendError(c, 'FORBIDDEN', '沒有主持人權限', msg.reqId);
          return this.onHostCmd(c, msg.reqId, msg.cmd);
      }
    } catch (e) {
      this.log.error('message handler failed', { conn: c.id, t: msg.t, ...errorFields(e) });
      this.sendError(c, 'INTERNAL', '伺服器錯誤');
    }
  }

  private isOtherVersionHello(raw: string): boolean {
    try {
      const o = JSON.parse(raw) as { t?: unknown; v?: unknown };
      return o?.t === 'hello' && o.v !== PROTOCOL_VERSION;
    } catch {
      return false;
    }
  }

  private onHello(c: Conn, msg: Extract<ClientMsg, { t: 'hello' }>): void {
    switch (msg.role) {
      case 'player': {
        let pid = msg.token ? this.engine.authenticate(msg.token) : null;
        let token = pid ? msg.token! : '';
        if (!pid) {
          if (msg.nickname === undefined) {
            return this.sendError(c, 'NEED_REGISTER', msg.token ? '身分已失效，請重新輸入暱稱加入' : '請輸入暱稱加入');
          }
          try {
            const r = this.engine.registerPlayer({ nickname: msg.nickname, table: msg.table });
            pid = r.playerId;
            token = r.token;
          } catch (e) {
            return this.sendMsg(c, this.errorMsg(e));
          }
          this.persist(false);
        }
        this.attach(c, 'player', pid);
        this.engine.touch(pid);
        this.sendMsg(c, { t: 'welcome', role: 'player', token, playerId: pid, state: this.engine.playerView(pid) });
        return;
      }
      case 'host': {
        if (!safeEqual(msg.adminToken, this.adminToken)) {
          c.authFailures++;
          this.log.warn('host auth failed', { conn: c.id, failures: c.authFailures });
          if (c.authFailures >= MAX_AUTH_FAILURES) {
            this.sendError(c, 'LOCKED', '錯誤次數過多，連線已封鎖');
            c.ws.close(CLOSE_POLICY, 'locked');
          } else {
            this.sendError(c, 'FORBIDDEN', '主持人密碼錯誤');
          }
          return;
        }
        this.attach(c, 'host', null);
        c.bucket = new TokenBucket(
          this.cfg.rateLimit.perSecond * HOST_RATE_MULTIPLIER,
          this.cfg.rateLimit.burst * HOST_RATE_MULTIPLIER,
        );
        this.log.info('host connected', { conn: c.id });
        this.sendMsg(c, { t: 'welcome', role: 'host', state: this.engine.hostView() });
        return;
      }
      case 'display': {
        this.attach(c, 'display', null);
        this.sendMsg(c, { t: 'welcome', role: 'display', state: this.engine.displayView() });
        return;
      }
    }
  }

  private attach(c: Conn, role: Role, playerId: string | null): void {
    c.role = role;
    c.playerId = playerId;
    if (c.helloTimer) {
      clearTimeout(c.helloTimer);
      c.helloTimer = null;
    }
    if (role === 'player' && playerId) {
      let set = this.playerConns.get(playerId);
      if (!set) this.playerConns.set(playerId, (set = new Set()));
      set.add(c);
    } else if (role === 'host') {
      this.hosts.add(c);
    } else if (role === 'display') {
      this.displays.add(c);
    }
    // 立即量一次 RTT，讓第一次按停就有合理的容忍窗
    this.sendPing(c, Date.now());
    this.viewersChanged();
  }

  /* ───────────── 需冪等的請求 ───────────── */

  private handleRequest(c: Conn, key: string, reqId: string, fn: () => Handled): void {
    if (this.reqCache.has(key)) {
      const cached = this.reqCache.get(key);
      if (cached) this.sendRaw(c, cached);
      return;
    }
    let out: Handled;
    try {
      out = fn();
    } catch (e) {
      out = { reply: this.errorMsg(e, reqId) };
    }
    const s = out.reply ? JSON.stringify(out.reply) : null;
    this.reqCache.set(key, s);
    if (s) this.sendRaw(c, s);
    out.after?.();
  }

  private onClaim(c: Conn, reqId: string): void {
    const pid = c.playerId!;
    this.handleRequest(c, `p:${pid}:${reqId}`, reqId, () => {
      const roundId = this.engine.currentRound()?.id ?? null;
      const r = this.engine.claim(pid);
      const row: ClaimRow = { roundId, playerId: pid, ok: r.ok, at: Date.now() };
      if (r.lines !== undefined) row.lines = r.lines;
      if (r.ok) {
        row.rank = r.rank;
        row.code = r.code;
      } else {
        row.reason = r.reason;
      }
      this.pendingClaims.push(row);

      if (!r.ok) {
        this.persist(false);
        const reply: ServerMsg = { t: 'claimResult', reqId, ok: false, reason: r.reason };
        if (r.retryAfterMs !== undefined) reply.retryAfterMs = r.retryAfterMs;
        return { reply, after: () => this.viewersChanged() };
      }

      this.persist(true);
      const p = this.engine.getPlayer(pid)!;
      const winner: PublicWinner = { roundId: roundId ?? '', rank: r.rank, nickname: p.nickname };
      if (p.table !== undefined) winner.table = p.table;
      this.log.info('winner', { round: roundId, rank: r.rank, player: pid });
      return {
        reply: { t: 'claimResult', reqId, ok: true, rank: r.rank, code: r.code },
        after: () => {
          this.broadcastAll({ t: 'winner', winner });
          if (r.closed) this.broadcastRoundClosed(r.closed);
          this.viewersChanged();
        },
      };
    });
  }

  private onStop(c: Conn, msg: Extract<ClientMsg, { t: 'stop' }>): void {
    const pid = c.playerId!;
    this.handleRequest(c, `p:${pid}:${msg.reqId}`, msg.reqId, () => {
      c.lastStopLagMs = msg.lagMs ?? null;
      const d = this.engine.stop(msg.spinId, pid, msg.index, stopToleranceMs(c.rttMs, msg.lagMs, this.engine.options.stopLagToleranceMs));
      this.recordDraw(d, c);
      // 成功時不另外回覆：draw 廣播就是結果
      return { reply: null, after: () => this.broadcastDraw(d) };
    });
  }

  /** 主持人指令：失敗時回 hostResult { ok:false, error }（訊息為可直接顯示的中文） */
  private onHostCmd(c: Conn, reqId: string, cmd: HostCmd): void {
    this.handleRequest(c, `h:${reqId}`, reqId, () => {
      this.log.info('host command', { conn: c.id, op: cmd.op });
      try {
        return this.execHostCmd(reqId, cmd);
      } catch (e) {
        if (!(e instanceof EngineError)) throw e;
        return { reply: { t: 'hostResult', reqId, ok: false, error: e.message } };
      }
    });
  }

  private execHostCmd(reqId: string, cmd: HostCmd): Handled {
    const ok: ServerMsg = { t: 'hostResult', reqId, ok: true };
    switch (cmd.op) {
      case 'createRound': {
        const { title, prize, winnerLimit, linesRequired } = cmd;
        this.engine.createRound({ title, prize, winnerLimit, linesRequired });
        this.persist(true);
        return { reply: ok, after: () => this.broadcastFullState() };
      }
      case 'startRound': {
        const r = this.engine.startRound();
        this.persist(true);
        this.log.info('round started', { round: r.roundId, dealt: r.dealt });
        return { reply: ok, after: () => this.broadcastFullState() };
      }
      case 'spin': {
        const sp = this.engine.spin();
        this.persist(true);
        return { reply: ok, after: () => this.broadcastSpin(sp.stopperId) };
      }
      case 'forceStop': {
        const d = this.engine.forceStop();
        this.recordDraw(d);
        return { reply: ok, after: () => this.broadcastDraw(d) };
      }
      case 'closeRound': {
        const res = this.engine.closeRound();
        this.persist(true);
        return { reply: ok, after: () => this.broadcastRoundClosed(res) };
      }
      case 'pause':
      case 'resume': {
        if (cmd.op === 'pause') this.engine.pause();
        else this.engine.resume();
        this.persist(true);
        return { reply: ok, after: () => this.broadcastFullState() };
      }
      case 'endSession': {
        const res = this.engine.endSession();
        this.persist(true);
        return {
          reply: ok,
          after: () => (res ? this.broadcastRoundClosed(res) : this.broadcastFullState()),
        };
      }
      case 'exportResults':
        return { reply: { t: 'hostResult', reqId, ok: true, csv: this.engine.exportCsv() } };
    }
  }

  /* ───────────── 持久化 ───────────── */

  /**
   * critical = true：立即同步寫入（開號、得獎、回合狀態、主持人指令）。
   * critical = false：在 persistDebounceMs 內合併寫入（註冊、無效提交、按停者斷線）。
   */
  private persist(critical: boolean): void {
    this.dirty = true;
    if (critical) {
      this.flush();
    } else if (!this.persistTimer) {
      this.persistTimer = setTimeout(() => this.flush(), this.cfg.persistDebounceMs);
    }
  }

  flush(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    if (this.storeClosed) return;
    if (!this.dirty && this.pendingDraws.length === 0 && this.pendingClaims.length === 0) return;
    const draws = this.pendingDraws;
    const claims = this.pendingClaims;
    try {
      this.store.write({ snapshotJson: this.engine.snapshotJson(), draws, claims, at: Date.now() });
      this.dirty = false;
      this.pendingDraws = [];
      this.pendingClaims = [];
    } catch (e) {
      // 寫入失敗不中斷遊戲；保留待寫資料，下次變更時重試
      this.log.error('persist failed', errorFields(e));
      if (!this.persistTimer) this.persistTimer = setTimeout(() => this.flush(), 1000);
    }
  }

  private recordDraw(d: DrawOutcome, by?: Conn): void {
    const roundId = this.engine.currentRound()?.id ?? '';
    const row: DrawRow = {
      roundId,
      seq: d.seq,
      number: d.number,
      by: d.by,
      spinId: d.spinId,
      clamped: d.clamped === true,
      at: Date.now(),
    };
    if (d.stopperId) row.stopperPlayerId = d.stopperId;
    if (d.index !== undefined) row.stopIndex = d.index;
    this.pendingDraws.push(row);
    if (d.clamped) {
      this.log.warn('stop index clamped', { round: roundId, seq: d.seq, player: d.stopperId, conn: by?.id, rttMs: by?.rttMs, lagMs: by?.lastStopLagMs });
    }
    this.persist(true);
  }

  /* ───────────── 廣播 ───────────── */

  private sendRaw(c: Conn, data: string): void {
    if (c.ws.readyState !== WebSocket.OPEN) return;
    if (c.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      this.skippedSends++;
      return;
    }
    c.ws.send(data);
  }

  private sendMsg(c: Conn, msg: ServerMsg): void {
    this.sendRaw(c, JSON.stringify(msg));
  }

  private sendError(c: Conn, code: ErrorCode, message: string, reqId?: string): void {
    const msg: ServerMsg = { t: 'error', code, message };
    if (reqId !== undefined) msg.reqId = reqId;
    this.sendMsg(c, msg);
  }

  private errorMsg(e: unknown, reqId?: string): ServerMsg {
    const msg: ServerMsg =
      e instanceof EngineError
        ? { t: 'error', code: e.code, message: e.message }
        : { t: 'error', code: 'INTERNAL', message: '伺服器錯誤' };
    if (!(e instanceof EngineError)) this.log.error('unexpected error', errorFields(e));
    if (reqId !== undefined) msg.reqId = reqId;
    return msg;
  }

  private sendState(c: Conn): void {
    switch (c.role) {
      case 'player':
        return this.sendMsg(c, { t: 'state', state: this.engine.playerView(c.playerId!) });
      case 'host':
        return this.sendMsg(c, { t: 'state', state: this.engine.hostView() });
      case 'display':
        return this.sendMsg(c, { t: 'state', state: this.engine.displayView() });
    }
  }

  /** 同一份字串送給所有已完成 hello 的連線 */
  private broadcastAll(msg: ServerMsg): void {
    const data = JSON.stringify(msg);
    for (const c of this.conns) if (c.role) this.sendRaw(c, data);
  }

  private broadcastDraw(d: DrawOutcome): void {
    const msg: ServerMsg = { t: 'draw', seq: d.seq, number: d.number, by: d.by, spinId: d.spinId };
    const nick = d.stopperId ? this.engine.getPlayer(d.stopperId)?.nickname : undefined;
    if (nick) msg.stopperNickname = nick;
    if (d.by === 'player' && d.index !== undefined) msg.index = d.index;
    this.broadcastAll(msg);
    this.viewersChanged();
  }

  /** spin 只序列化兩個版本：按停者（youAreStopper=true）與其他人 */
  private broadcastSpin(stopperId: string | null): void {
    const info = this.engine.currentSpinInfo();
    if (!info) return;
    const normal = JSON.stringify({ t: 'spin', youAreStopper: false, ...info } satisfies ServerMsg);
    const stopperConns = stopperId ? this.playerConns.get(stopperId) : undefined;
    const special = stopperConns ? JSON.stringify({ t: 'spin', youAreStopper: true, ...info } satisfies ServerMsg) : normal;
    for (const c of this.conns) {
      if (!c.role) continue;
      this.sendRaw(c, stopperConns?.has(c) ? special : normal);
    }
    this.viewersChanged();
  }

  private broadcastRoundClosed(res: RoundResult): void {
    this.log.info('round closed', { round: res.roundId, reason: res.reason, winners: res.winners.length });
    this.broadcastAll({ t: 'roundClosed', roundId: res.roundId, reason: res.reason, winners: res.winners.map(toPublic) });
    this.broadcastFullState();
  }

  /** 結構性變化（回合建立/開始/結束、暫停/繼續）時，每個連線收到完整 state */
  private broadcastFullState(): void {
    for (const [pid, set] of this.playerConns) {
      const data = JSON.stringify({ t: 'state', state: this.engine.playerView(pid) } satisfies ServerMsg);
      for (const c of set) this.sendRaw(c, data);
    }
    this.sendToHosts();
    this.sendToDisplays();
  }

  private sendToHosts(): void {
    if (this.hostTimer) {
      clearTimeout(this.hostTimer);
      this.hostTimer = null;
    }
    if (this.hosts.size === 0) return;
    const data = JSON.stringify({ t: 'state', state: this.engine.hostView() } satisfies ServerMsg);
    for (const c of this.hosts) this.sendRaw(c, data);
  }

  private sendToDisplays(): void {
    if (this.displayTimer) {
      clearTimeout(this.displayTimer);
      this.displayTimer = null;
    }
    this.lastDisplayOnline = this.engine.onlineCount();
    if (this.displays.size === 0) return;
    const data = JSON.stringify({ t: 'state', state: this.engine.displayView() } satisfies ServerMsg);
    for (const c of this.displays) this.sendRaw(c, data);
  }

  /**
   * 一般狀態變化（連線數、提交紀錄、開號後的得獎者等）：
   * 主持人頁每 250ms 最多更新一次；大螢幕只在在線人數改變時每 3 秒最多更新一次
   * （其餘資訊大螢幕已由 spin/draw/winner 增量訊息取得）。
   */
  private viewersChanged(): void {
    if (this.hosts.size > 0 && !this.hostTimer) {
      this.hostTimer = setTimeout(() => {
        this.hostTimer = null;
        this.sendToHosts();
      }, HOST_STATE_THROTTLE_MS);
    }
    if (this.displays.size > 0 && !this.displayTimer) {
      this.displayTimer = setTimeout(() => {
        this.displayTimer = null;
        if (this.engine.onlineCount() !== this.lastDisplayOnline) this.sendToDisplays();
      }, DISPLAY_ONLINE_THROTTLE_MS);
    }
  }

  /* ───────────── 關閉 ───────────── */

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    for (const t of this.intervals) clearInterval(t);
    for (const t of [this.hostTimer, this.displayTimer]) if (t) clearTimeout(t);
    this.flush();

    const allClosed = Promise.all(
      [...this.conns].map(
        (c) =>
          new Promise<void>((resolve) => {
            if (c.ws.readyState === WebSocket.CLOSED) return resolve();
            c.ws.once('close', () => resolve());
            c.ws.close(CLOSE_RESTART, 'server restart');
          }),
      ),
    );
    await Promise.race([allClosed, new Promise((r) => setTimeout(r, 1000))]);
    for (const c of this.conns) c.ws.terminate();
    this.wss.close();
    await new Promise<void>((resolve) => {
      this.http.close(() => resolve());
      this.http.closeAllConnections();
    });
    this.flush();
    this.storeClosed = true;
    this.store.close();
    this.log.info('server closed');
  }
}

function parsedErrorMessage(raw: string): string {
  return raw.trimStart().startsWith('{') ? '訊息格式錯誤' : '訊息必須是 JSON';
}
