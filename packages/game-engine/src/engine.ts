import {
  BINGO_MAX_NUMBER,
  DEFAULT_REEL,
  DEFAULT_STOP_LAG_TOLERANCE_MS,
  HEARTBEAT_MS,
  clampStopIndex,
  cleanNickname,
  cleanTable,
  cleanText,
  reelNumberAt,
} from '@yearend/shared';
import type {
  ClaimLog,
  ClaimReason,
  DisplayView,
  DrawBy,
  DrawInfo,
  FlaggedPlayer,
  HostView,
  HostWinner,
  PlayerView,
  PublicWinner,
  ReelParams,
  RoundClosedReason,
  RoundConfig,
  RoundInfo,
  RoundSummary,
  SessionPhase,
  SpinInfo,
  StatusResponse,
} from '@yearend/shared';
import { countLines, generateCard, shuffle } from './card';
import {
  EngineError,
  type ClaimResult,
  type DrawOutcome,
  type EngineDeps,
  type EngineOptions,
  type EngineSnapshot,
  type PlayerRec,
  type RoundRec,
  type RoundResult,
  type SpinOutcome,
  type SpinRec,
} from './types';

export const DEFAULT_OPTIONS: Readonly<EngineOptions> = Object.freeze({
  maxPlayers: 1500,
  stopTimeoutMs: 15_000,
  noStopperTimeoutMs: 6_000,
  stopperDisconnectGraceMs: 3_000,
  heartbeatMs: HEARTBEAT_MS,
  claimCooldownMs: 10_000,
  flagInvalidClaims: 5,
  oneWinPerSession: true,
  reel: { ...DEFAULT_REEL },
  stopLagToleranceMs: DEFAULT_STOP_LAG_TOLERANCE_MS,
  maxClaimLog: 500,
});

const HOST_CLAIMS_SHOWN = 100;
const RECENT_DRAWS_SHOWN = 10;
const TITLE_MAX = 40;
const PRIZE_MAX = 40;
const WINNER_LIMIT_MAX = 500;
const LINES_MAX = 12;
const HEX = '0123456789abcdef';
const TAU = Math.PI * 2;
/** 台灣時間（UTC+8），只用於匯出 CSV 的人類可讀時間 */
const TZ_OFFSET_MS = 8 * 3600_000;

function emptyState(): EngineSnapshot {
  return {
    v: 1,
    sessionEnded: false,
    playerSeq: 0,
    players: [],
    rounds: [],
    currentRoundId: null,
    spin: null,
    claims: [],
  };
}

/** 快照一律為純 JSON，複製也以 JSON 往返，順便保證可序列化 */
function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function mergeOptions(o: Partial<EngineOptions>): EngineOptions {
  const opts: EngineOptions = { ...DEFAULT_OPTIONS, ...o, reel: { ...DEFAULT_OPTIONS.reel, ...o.reel } };
  const { itemMs, wobble, periodMs } = opts.reel;
  if (!(itemMs > 0) || !(periodMs > 0) || !(wobble >= 0 && wobble < 1)) {
    throw new Error('invalid reel options: itemMs > 0, periodMs > 0, 0 ≤ wobble < 1');
  }
  return opts;
}

/**
 * 賓果引擎：純邏輯、無 I/O。
 *
 * 所有會改變狀態的方法都是同步的；呼叫端（game-server）負責：
 * - 依回傳值廣播訊息、
 * - 每次變更後持久化 `snapshot()`、
 * - 以計時器定期呼叫 `checkTimeout()`。
 */
export class BingoEngine {
  private s: EngineSnapshot;
  private readonly opts: EngineOptions;
  private readonly byId = new Map<string, PlayerRec>();
  private readonly byTokenHash = new Map<string, PlayerRec>();

  constructor(
    private readonly deps: EngineDeps,
    options: Partial<EngineOptions> = {},
    snapshot?: EngineSnapshot,
  ) {
    this.opts = mergeOptions(options);
    if (snapshot) {
      if (snapshot.v !== 1) throw new Error(`unsupported snapshot version ${String(snapshot.v)}`);
      this.s = clone(snapshot);
      // 連線狀態是暫態：重啟後一律視為離線，等客戶端重連
      for (const p of this.s.players) p.online = false;
    } else {
      this.s = emptyState();
    }
    for (const p of this.s.players) {
      this.byId.set(p.id, p);
      this.byTokenHash.set(p.tokenHash, p);
    }
  }

  static restore(snapshot: EngineSnapshot, deps: EngineDeps, options: Partial<EngineOptions> = {}): BingoEngine {
    return new BingoEngine(deps, options, snapshot);
  }

  get options(): Readonly<EngineOptions> {
    return this.opts;
  }

  /* ───────────── 玩家 ───────────── */

  registerPlayer(input: { nickname: unknown; table?: unknown }): { playerId: string; token: string } {
    const nickname = cleanNickname(input.nickname);
    if (!nickname) throw new EngineError('BAD_NICKNAME', '請輸入 1–12 個字的暱稱');
    if (this.s.players.length >= this.opts.maxPlayers) {
      throw new EngineError('SERVER_FULL', '參加人數已達上限，暫時無法加入');
    }
    let token = this.newToken();
    while (this.byTokenHash.has(this.deps.hash(token))) token = this.newToken();

    const now = this.deps.now();
    const rec: PlayerRec = {
      id: `p${++this.s.playerSeq}`,
      tokenHash: this.deps.hash(token),
      nickname,
      createdAt: now,
      lastSeenAt: now,
      online: true,
      invalidClaims: 0,
      cooldownUntil: 0,
      stoppedInSession: false,
      wonInSession: false,
    };
    const table = cleanTable(input.table);
    if (table !== undefined) rec.table = table;

    this.s.players.push(rec);
    this.byId.set(rec.id, rec);
    this.byTokenHash.set(rec.tokenHash, rec);
    return { playerId: rec.id, token };
  }

  /** 以 token 找回玩家；找不到回傳 null（呼叫端應要求重新註冊） */
  authenticate(token: string): string | null {
    return this.byTokenHash.get(this.deps.hash(token))?.id ?? null;
  }

  /** 連線建立或收到心跳時呼叫 */
  touch(playerId: string): void {
    const p = this.requirePlayer(playerId);
    p.online = true;
    p.lastSeenAt = this.deps.now();
  }

  /**
   * 玩家最後一條連線關閉時呼叫。
   * 若他是目前轉盤的按停者，逾時縮短為寬限時間（預設 3 秒），屆時由系統抽號。
   */
  disconnect(playerId: string): void {
    const p = this.byId.get(playerId);
    if (!p) return;
    p.online = false;
    const sp = this.s.spin;
    if (sp && sp.stopperId === playerId) {
      sp.deadlineAt = Math.min(sp.deadlineAt, this.deps.now() + this.opts.stopperDisconnectGraceMs);
    }
  }

  getPlayer(playerId: string): Readonly<PlayerRec> | undefined {
    return this.byId.get(playerId);
  }

  /* ───────────── 回合 ───────────── */

  createRound(cfg: RoundConfig): RoundInfo {
    this.assertSessionOpen();
    const cur = this.currentRoundRec();
    if (cur && cur.status !== 'CLOSED') throw new EngineError('INVALID_STATE', '目前的回合尚未結束');

    const title = cleanText(cfg.title, TITLE_MAX);
    const prize = cleanText(cfg.prize ?? '', PRIZE_MAX);
    const { winnerLimit, linesRequired } = cfg;
    if (!title) throw new EngineError('BAD_MESSAGE', '請輸入回合標題');
    if (!Number.isInteger(winnerLimit) || winnerLimit < 1 || winnerLimit > WINNER_LIMIT_MAX) {
      throw new EngineError('BAD_MESSAGE', `得獎名額須為 1–${WINNER_LIMIT_MAX} 的整數`);
    }
    if (!Number.isInteger(linesRequired) || linesRequired < 1 || linesRequired > LINES_MAX) {
      throw new EngineError('BAD_MESSAGE', `連線數須為 1–${LINES_MAX} 的整數`);
    }

    const no = this.s.rounds.length + 1;
    const r: RoundRec = {
      id: `r${no}`,
      no,
      title,
      prize,
      winnerLimit,
      linesRequired,
      status: 'PENDING',
      paused: false,
      createdAt: this.deps.now(),
      spinCount: 0,
      cards: {},
      draws: [],
      winners: [],
    };
    this.s.rounds.push(r);
    this.s.currentRoundId = r.id;
    return this.roundInfo(r);
  }

  /** 開始回合：為所有已註冊玩家各發一張新卡 */
  startRound(): { roundId: string; dealt: number } {
    this.assertSessionOpen();
    const r = this.requireRound('PENDING');
    for (const p of this.s.players) r.cards[p.id] = generateCard(this.deps.rng);
    r.status = 'RUNNING';
    r.startedAt = this.deps.now();
    return { roundId: r.id, dealt: this.s.players.length };
  }

  /** 主持人結束回合（PENDING 的回合也可直接取消） */
  closeRound(): RoundResult {
    const r = this.currentRoundRec();
    if (!r || r.status === 'CLOSED') throw new EngineError('INVALID_STATE', '目前沒有進行中的回合');
    return this.close(r, 'HOST');
  }

  /** 暫停：凍結轉盤與提交。進行中的轉盤會取消（不開號），按停者保留下次被選的資格 */
  pause(): void {
    const r = this.requireRound('RUNNING');
    if (r.paused) throw new EngineError('INVALID_STATE', '已經是暫停狀態');
    r.paused = true;
    this.cancelSpin();
  }

  resume(): void {
    const r = this.requireRound('RUNNING');
    if (!r.paused) throw new EngineError('INVALID_STATE', '目前沒有暫停');
    r.paused = false;
  }

  /** 結束場次；若有未結束的回合一併結束。重複呼叫無副作用 */
  endSession(): RoundResult | null {
    if (this.s.sessionEnded) return null;
    const r = this.currentRoundRec();
    const result = r && r.status !== 'CLOSED' ? this.close(r, 'SESSION_END') : null;
    this.s.sessionEnded = true;
    return result;
  }

  /* ───────────── 轉盤 ───────────── */

  /**
   * 開始一次轉盤：從尚未開出的號碼打亂成號碼帶，並隨機挑一位按停者。
   * 按停者條件：本回合有卡、在線、最近兩個心跳週期內有心跳、本場次尚未當過（全部當過才重置）。
   */
  spin(): SpinOutcome {
    const r = this.requireRound('RUNNING');
    if (r.paused) throw new EngineError('INVALID_STATE', '回合已暫停');
    if (this.s.spin) throw new EngineError('INVALID_STATE', '轉盤正在轉動');
    const remaining = this.remainingNumbers(r);
    if (remaining.length === 0) throw new EngineError('INVALID_STATE', '號碼已全部開出，請結束回合');

    const now = this.deps.now();
    const stopperId = this.pickStopper(r);
    const reel: ReelParams = {
      ...this.opts.reel,
      phase: (this.deps.rng.int(1_000_000) / 1_000_000) * TAU,
      numbers: shuffle(this.deps.rng, remaining),
    };
    r.spinCount++;
    const timeout = stopperId ? this.opts.stopTimeoutMs : this.opts.noStopperTimeoutMs;
    const sp: SpinRec = {
      spinId: `${r.id}-s${r.spinCount}`,
      roundId: r.id,
      stopperId,
      reel,
      startedAt: now,
      deadlineAt: now + timeout,
    };
    if (stopperId) this.byId.get(stopperId)!.stoppedInSession = true;
    this.s.spin = sp;
    return { spinId: sp.spinId, stopperId, reel: sp.reel, startedAt: sp.startedAt, deadlineAt: sp.deadlineAt };
  }

  /**
   * 按停。
   * - by = 玩家 ID：必須是本次按停者。`index` 是他按下瞬間畫面中央的格子序號，
   *   以 `clampStopIndex` 夾到延遲容忍窗內後，開出該格的號碼（＝他看到的號碼）。
   *   已超過逾時則改由系統抽號。
   * - by = 'system'：由伺服器隨機抽號。
   *
   * @param toleranceMs 可由伺服器依該連線量到的延遲（RTT）收緊，預設 `stopLagToleranceMs`
   */
  stop(spinId: string, by: string, index?: number, toleranceMs?: number): DrawOutcome {
    const sp = this.s.spin;
    if (!sp || sp.spinId !== spinId) throw new EngineError('NO_SPIN', '這次轉盤已經結束');
    if (by === 'system') return this.drawBySystem(sp);
    if (sp.stopperId !== by) throw new EngineError('NOT_STOPPER', '這次不是你按停');

    const now = this.deps.now();
    if (now > sp.deadlineAt) return this.drawBySystem(sp);

    const tol = toleranceMs ?? this.opts.stopLagToleranceMs;
    const requested = index ?? Number.NaN;
    const idx = clampStopIndex(sp.reel, now - sp.startedAt, tol, requested);
    const clamped = !Number.isFinite(requested) || idx !== Math.floor(requested);
    return this.commitDraw(sp, reelNumberAt(sp.reel, idx), 'player', { stopperId: by, index: idx, clamped });
  }

  /** 主持人強制停止：系統抽號 */
  forceStop(): DrawOutcome {
    const sp = this.s.spin;
    if (!sp) throw new EngineError('NO_SPIN', '目前沒有轉動中的轉盤');
    return this.drawBySystem(sp);
  }

  /** 逾時檢查；伺服器以計時器定期呼叫（例如每 250 ms） */
  checkTimeout(): DrawOutcome | null {
    const sp = this.s.spin;
    if (!sp || this.deps.now() < sp.deadlineAt) return null;
    return this.drawBySystem(sp);
  }

  currentSpin(): Readonly<SpinRec> | null {
    return this.s.spin;
  }

  /* ───────────── 提交 ───────────── */

  claim(playerId: string): ClaimResult {
    const p = this.requirePlayer(playerId);
    const r = this.currentRoundRec();
    const now = this.deps.now();

    const fail = (reason: ClaimReason, extra: { retryAfterMs?: number; lines?: number } = {}): ClaimResult => {
      this.logClaim({ at: now, playerId: p.id, nickname: p.nickname, table: p.table, ok: false, reason, lines: extra.lines });
      return { ok: false, reason, ...extra };
    };

    if (!r || r.status !== 'RUNNING' || r.paused) return fail('NOT_RUNNING');
    if (r.winners.some((w) => w.playerId === p.id) || (this.opts.oneWinPerSession && p.wonInSession)) {
      return fail('ALREADY_WON');
    }
    const card = r.cards[p.id];
    if (!card) return fail('NO_CARD');
    if (p.cooldownUntil > now) return fail('COOLDOWN', { retryAfterMs: p.cooldownUntil - now });
    if (r.winners.length >= r.winnerLimit) return fail('ROUND_FULL');

    const lines = countLines(card, new Set(r.draws.map((d) => d.number)));
    if (lines < r.linesRequired) {
      p.invalidClaims++;
      p.cooldownUntil = now + this.opts.claimCooldownMs;
      return fail('NO_LINE', { lines, retryAfterMs: this.opts.claimCooldownMs });
    }

    const rank = r.winners.length + 1;
    const code = this.newWinnerCode(r);
    r.winners.push({ playerId: p.id, rank, code, at: now });
    p.wonInSession = true;
    this.logClaim({ at: now, playerId: p.id, nickname: p.nickname, table: p.table, ok: true, rank, lines });

    const closed = r.winners.length >= r.winnerLimit ? this.close(r, 'FULL') : undefined;
    return closed ? { ok: true, rank, code, lines, closed } : { ok: true, rank, code, lines };
  }

  /* ───────────── 檢視 ───────────── */

  phase(): SessionPhase {
    if (this.s.sessionEnded) return 'ended';
    const r = this.currentRoundRec();
    if (!r) return 'idle';
    return r.status === 'RUNNING' ? 'running' : 'waiting';
  }

  onlineCount(): number {
    let n = 0;
    for (const p of this.s.players) if (p.online) n++;
    return n;
  }

  currentRound(): RoundInfo | null {
    const r = this.currentRoundRec();
    return r ? this.roundInfo(r) : null;
  }

  status(): StatusResponse {
    const r = this.currentRoundRec();
    const res: StatusResponse = { phase: this.phase(), online: this.onlineCount() };
    if (r && !this.s.sessionEnded) res.roundTitle = r.title;
    return res;
  }

  playerView(playerId: string): PlayerView {
    const p = this.requirePlayer(playerId);
    const r = this.currentRoundRec();
    const now = this.deps.now();
    const spin = this.spinInfo(now);
    const win = r?.winners.find((w) => w.playerId === p.id);
    const card = r?.cards[p.id];
    return {
      role: 'player',
      phase: this.phase(),
      round: r ? this.roundInfo(r) : null,
      card: card ? card.slice() : null,
      drawn: r ? r.draws.map((d) => d.number) : [],
      lastSeq: r ? r.draws.length : 0,
      spin: spin ? { ...spin, youAreStopper: this.s.spin!.stopperId === p.id } : null,
      winners: r ? this.publicWinners(r) : [],
      me: {
        playerId: p.id,
        nickname: p.nickname,
        ...(p.table !== undefined ? { table: p.table } : {}),
        ...(win && r ? { win: { roundId: r.id, rank: win.rank, code: win.code } } : {}),
        wonInSession: p.wonInSession,
        cooldownMs: Math.max(0, p.cooldownUntil - now),
      },
    };
  }

  displayView(): DisplayView {
    const r = this.currentRoundRec();
    return {
      role: 'display',
      phase: this.phase(),
      round: r ? this.roundInfo(r) : null,
      drawn: r ? r.draws.map((d) => d.number) : [],
      lastSeq: r ? r.draws.length : 0,
      recent: r ? this.recentDraws(r) : [],
      spin: this.spinInfo(this.deps.now()),
      winners: r ? this.publicWinners(r) : [],
      onlineCount: this.onlineCount(),
    };
  }

  hostView(): HostView {
    const r = this.currentRoundRec();
    const flagged: FlaggedPlayer[] = [];
    for (const p of this.s.players) {
      if (p.invalidClaims >= this.opts.flagInvalidClaims) {
        flagged.push({ playerId: p.id, nickname: p.nickname, table: p.table, invalidClaims: p.invalidClaims });
      }
    }
    return {
      role: 'host',
      phase: this.phase(),
      round: r ? this.roundInfo(r) : null,
      drawn: r ? r.draws.map((d) => d.number) : [],
      lastSeq: r ? r.draws.length : 0,
      recent: r ? this.recentDraws(r) : [],
      spin: this.spinInfo(this.deps.now()),
      winners: r ? this.hostWinners(r) : [],
      onlineCount: this.onlineCount(),
      registeredCount: this.s.players.length,
      claims: this.s.claims.slice(-HOST_CLAIMS_SHOWN).reverse(),
      flagged,
      rounds: this.s.rounds.map(
        (x): RoundSummary => ({ ...this.roundInfo(x), drawCount: x.draws.length, winners: this.hostWinners(x) }),
      ),
    };
  }

  /** 全部回合的得獎結果 CSV（不含 BOM；下載端自行加上） */
  exportCsv(): string {
    const rows: string[][] = [['回合', '標題', '獎項', '名次', '暱稱', '桌號', '驗證碼', '得獎時間(UTC+8)']];
    for (const r of this.s.rounds) {
      for (const w of this.hostWinners(r)) {
        rows.push([String(r.no), r.title, r.prize, String(w.rank), w.nickname, w.table ?? '', w.code, formatTime(w.at)]);
      }
    }
    return rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }

  snapshot(): EngineSnapshot {
    return clone(this.s);
  }

  /** 快照的 JSON 字串（持久化用；省去 snapshot() 的深複製） */
  snapshotJson(): string {
    return JSON.stringify(this.s);
  }

  /** 目前轉盤的公開資訊（時間以「現在」計算的相對值）；沒有轉盤時為 null */
  currentSpinInfo(): SpinInfo | null {
    return this.spinInfo(this.deps.now());
  }

  /* ───────────── 內部 ───────────── */

  private currentRoundRec(): RoundRec | null {
    const id = this.s.currentRoundId;
    return id ? (this.s.rounds.find((r) => r.id === id) ?? null) : null;
  }

  private requireRound(status: RoundRec['status']): RoundRec {
    const r = this.currentRoundRec();
    if (!r || r.status !== status) {
      const label = { PENDING: '尚未開始', RUNNING: '進行中', CLOSED: '已結束' }[status];
      throw new EngineError('INVALID_STATE', `目前沒有${label}的回合`);
    }
    return r;
  }

  private requirePlayer(playerId: string): PlayerRec {
    const p = this.byId.get(playerId);
    if (!p) throw new EngineError('BAD_TOKEN', '找不到這位玩家，請重新加入');
    return p;
  }

  private assertSessionOpen(): void {
    if (this.s.sessionEnded) throw new EngineError('INVALID_STATE', '場次已結束');
  }

  private remainingNumbers(r: RoundRec): number[] {
    const drawn = new Set(r.draws.map((d) => d.number));
    const out: number[] = [];
    for (let n = 1; n <= BINGO_MAX_NUMBER; n++) if (!drawn.has(n)) out.push(n);
    return out;
  }

  private pickStopper(r: RoundRec): string | null {
    const now = this.deps.now();
    const freshWithin = this.opts.heartbeatMs * 2;
    const candidates = this.s.players.filter((p) => r.cards[p.id] && p.online && now - p.lastSeenAt <= freshWithin);
    if (candidates.length === 0) return null;
    let pool = candidates.filter((p) => !p.stoppedInSession);
    if (pool.length === 0) {
      for (const p of this.s.players) p.stoppedInSession = false;
      pool = candidates;
    }
    return pool[this.deps.rng.int(pool.length)]!.id;
  }

  private drawBySystem(sp: SpinRec): DrawOutcome {
    const n = sp.reel.numbers[this.deps.rng.int(sp.reel.numbers.length)]!;
    return this.commitDraw(sp, n, 'system', {});
  }

  private commitDraw(
    sp: SpinRec,
    number: number,
    by: DrawBy,
    extra: { stopperId?: string; index?: number; clamped?: boolean },
  ): DrawOutcome {
    const r = this.s.rounds.find((x) => x.id === sp.roundId);
    if (!r) throw new EngineError('INTERNAL', 'spin round missing');
    const seq = r.draws.length + 1;
    r.draws.push({ seq, number, by, ...(extra.stopperId ? { stopperId: extra.stopperId } : {}), at: this.deps.now() });
    this.s.spin = null;
    const out: DrawOutcome = { spinId: sp.spinId, seq, number, by };
    if (extra.stopperId) out.stopperId = extra.stopperId;
    if (extra.index !== undefined) out.index = extra.index;
    if (extra.clamped) out.clamped = true;
    return out;
  }

  /** 取消進行中的轉盤（不開號）；按停者恢復被選資格 */
  private cancelSpin(): void {
    const sp = this.s.spin;
    if (!sp) return;
    if (sp.stopperId) {
      const p = this.byId.get(sp.stopperId);
      if (p) p.stoppedInSession = false;
    }
    this.s.spin = null;
  }

  private close(r: RoundRec, reason: RoundClosedReason): RoundResult {
    if (this.s.spin?.roundId === r.id) this.cancelSpin();
    r.status = 'CLOSED';
    r.paused = false;
    r.closedReason = reason;
    r.closedAt = this.deps.now();
    return { roundId: r.id, reason, winners: this.hostWinners(r) };
  }

  private logClaim(log: ClaimLog): void {
    if (log.table === undefined) delete log.table;
    if (log.lines === undefined) delete log.lines;
    this.s.claims.push(log);
    const over = this.s.claims.length - this.opts.maxClaimLog;
    if (over > 0) this.s.claims.splice(0, over);
  }

  private newToken(): string {
    let t = '';
    for (let i = 0; i < 32; i++) t += HEX[this.deps.rng.int(16)];
    return t;
  }

  /** 4 碼驗證碼，回合內不重複 */
  private newWinnerCode(r: RoundRec): string {
    const used = new Set(r.winners.map((w) => w.code));
    for (let i = 0; i < 50; i++) {
      const c = String(this.deps.rng.int(10_000)).padStart(4, '0');
      if (!used.has(c)) return c;
    }
    // 理論上 winnerLimit ≤ 500，不會走到這裡；保底線性搜尋
    const start = this.deps.rng.int(10_000);
    for (let i = 0; i < 10_000; i++) {
      const c = String((start + i) % 10_000).padStart(4, '0');
      if (!used.has(c)) return c;
    }
    throw new EngineError('INTERNAL', 'winner codes exhausted');
  }

  private roundInfo(r: RoundRec): RoundInfo {
    const info: RoundInfo = {
      id: r.id,
      no: r.no,
      title: r.title,
      prize: r.prize,
      winnerLimit: r.winnerLimit,
      linesRequired: r.linesRequired,
      status: r.status,
      paused: r.paused,
      winnersCount: r.winners.length,
    };
    if (r.closedReason) info.closedReason = r.closedReason;
    return info;
  }

  private spinInfo(now: number): SpinInfo | null {
    const sp = this.s.spin;
    if (!sp) return null;
    return {
      spinId: sp.spinId,
      stopperNickname: sp.stopperId ? (this.byId.get(sp.stopperId)?.nickname ?? null) : null,
      reel: sp.reel,
      elapsedMs: Math.max(0, now - sp.startedAt),
      deadlineInMs: Math.max(0, sp.deadlineAt - now),
    };
  }

  private recentDraws(r: RoundRec): DrawInfo[] {
    return r.draws
      .slice(-RECENT_DRAWS_SHOWN)
      .reverse()
      .map((d) => {
        const info: DrawInfo = { seq: d.seq, number: d.number, by: d.by };
        const nick = d.stopperId ? this.byId.get(d.stopperId)?.nickname : undefined;
        if (nick) info.stopperNickname = nick;
        return info;
      });
  }

  private publicWinners(r: RoundRec): PublicWinner[] {
    return r.winners.map((w) => {
      const p = this.byId.get(w.playerId);
      const pw: PublicWinner = { roundId: r.id, rank: w.rank, nickname: p?.nickname ?? '?' };
      if (p?.table !== undefined) pw.table = p.table;
      return pw;
    });
  }

  private hostWinners(r: RoundRec): HostWinner[] {
    return r.winners.map((w) => {
      const p = this.byId.get(w.playerId);
      const hw: HostWinner = {
        roundId: r.id,
        rank: w.rank,
        nickname: p?.nickname ?? '?',
        playerId: w.playerId,
        code: w.code,
        at: w.at,
      };
      if (p?.table !== undefined) hw.table = p.table;
      return hw;
    });
  }
}

function formatTime(ms: number): string {
  return new Date(ms + TZ_OFFSET_MS).toISOString().replace('T', ' ').slice(0, 19);
}

/** CSV 欄位跳脫；開頭為 = + - @ 的值加上單引號，避免 Excel 公式注入 */
export function csvCell(v: string): string {
  let s = v;
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
