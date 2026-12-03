import type {
  ClaimLog,
  ClaimReason,
  DrawBy,
  ErrorCode,
  HostWinner,
  ReelParams,
  RoundClosedReason,
  RoundStatus,
} from '@yearend/shared';

export interface Rng {
  /** 回傳 [0, maxExclusive) 的均勻整數 */
  int(maxExclusive: number): number;
}

export interface EngineDeps {
  rng: Rng;
  now(): number;
  /** token 雜湊（伺服器用 SHA-256）；引擎與快照只保存雜湊，不保存原始 token */
  hash(token: string): string;
}

export interface EngineOptions {
  maxPlayers: number;
  /** 按停者逾時（STOP_TIMEOUT_MS） */
  stopTimeoutMs: number;
  /** 沒有可選按停者時，轉盤轉多久由系統抽號 */
  noStopperTimeoutMs: number;
  /**
   * 按停者在轉盤中斷線時，最多再等多久就由系統抽號（給手機短暫斷線重連的機會）。
   * 規格寫「斷線即自動抽號」，此為寬限調整，記於 docs/decisions.md。
   */
  stopperDisconnectGraceMs: number;
  heartbeatMs: number;
  claimCooldownMs: number;
  /** 累計無效提交達此次數時在主持人頁標記 */
  flagInvalidClaims: number;
  oneWinPerSession: boolean;
  reel: { itemMs: number; wobble: number; periodMs: number };
  stopLagToleranceMs: number;
  /** 快照中保留的提交紀錄筆數上限 */
  maxClaimLog: number;
}

export class EngineError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'EngineError';
  }
}

/* ───── 可序列化狀態 ───── */

export interface PlayerRec {
  id: string;
  tokenHash: string;
  nickname: string;
  table?: string;
  createdAt: number;
  lastSeenAt: number;
  /** 暫態：重啟還原後一律為 false，等客戶端重連 */
  online: boolean;
  invalidClaims: number;
  cooldownUntil: number;
  stoppedInSession: boolean;
  wonInSession: boolean;
}

export interface DrawRec {
  seq: number;
  number: number;
  by: DrawBy;
  stopperId?: string;
  at: number;
}

export interface WinnerRec {
  playerId: string;
  rank: number;
  code: string;
  at: number;
}

export interface RoundRec {
  id: string;
  no: number;
  title: string;
  prize: string;
  winnerLimit: number;
  linesRequired: number;
  status: RoundStatus;
  paused: boolean;
  closedReason?: RoundClosedReason;
  createdAt: number;
  startedAt?: number;
  closedAt?: number;
  spinCount: number;
  /** playerId → 25 格卡片 */
  cards: Record<string, number[]>;
  draws: DrawRec[];
  winners: WinnerRec[];
}

export interface SpinRec {
  spinId: string;
  roundId: string;
  stopperId: string | null;
  reel: ReelParams;
  startedAt: number;
  deadlineAt: number;
}

export interface EngineSnapshot {
  v: 1;
  sessionEnded: boolean;
  playerSeq: number;
  players: PlayerRec[];
  rounds: RoundRec[];
  currentRoundId: string | null;
  spin: SpinRec | null;
  claims: ClaimLog[];
}

/* ───── 回傳值 ───── */

export interface SpinOutcome {
  spinId: string;
  stopperId: string | null;
  reel: ReelParams;
  startedAt: number;
  deadlineAt: number;
}

export interface DrawOutcome {
  spinId: string;
  seq: number;
  number: number;
  by: DrawBy;
  stopperId?: string;
  /** 按停者實際停下的格子序號（by=player 時） */
  index?: number;
  /** 回報的序號被夾到容忍窗內（疑似延遲過大或竄改） */
  clamped?: boolean;
}

export interface RoundResult {
  roundId: string;
  reason: RoundClosedReason;
  winners: HostWinner[];
}

export type ClaimResult =
  | { ok: true; rank: number; code: string; lines: number; closed?: RoundResult }
  | { ok: false; reason: ClaimReason; retryAfterMs?: number; lines?: number };
