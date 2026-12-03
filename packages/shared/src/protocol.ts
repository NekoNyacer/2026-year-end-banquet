import type { ReelParams } from './reel';

/* ───────────── 共用資料型別 ───────────── */

/**
 * 場次階段（首頁狀態燈）
 * - idle：尚未建立任何回合（未開放）
 * - waiting：回合已建立但未開始，或兩回合之間（等待中）
 * - running：回合進行中
 * - ended：主持人已結束場次
 */
export type SessionPhase = 'idle' | 'waiting' | 'running' | 'ended';

export type RoundStatus = 'PENDING' | 'RUNNING' | 'CLOSED';
export type RoundClosedReason = 'FULL' | 'HOST' | 'SESSION_END';

export interface RoundConfig {
  title: string;
  prize?: string;
  winnerLimit: number;
  linesRequired: number;
}

export interface RoundInfo {
  id: string;
  no: number;
  title: string;
  prize: string;
  winnerLimit: number;
  linesRequired: number;
  status: RoundStatus;
  paused: boolean;
  winnersCount: number;
  closedReason?: RoundClosedReason;
}

export type DrawBy = 'player' | 'system';

export interface DrawInfo {
  seq: number;
  number: number;
  by: DrawBy;
  stopperNickname?: string;
}

export interface PublicWinner {
  roundId: string;
  rank: number;
  nickname: string;
  table?: string;
}

export interface HostWinner extends PublicWinner {
  playerId: string;
  code: string;
  at: number;
}

export interface SpinInfo {
  spinId: string;
  /** null = 沒有可選的按停者，時間到由系統抽號 */
  stopperNickname: string | null;
  reel: ReelParams;
  /** 伺服器送出此資料時，轉盤已轉動的毫秒數（新轉盤為 0；重連時 > 0） */
  elapsedMs: number;
  /** 距離逾時（系統自動抽號）還有多少毫秒；以相對時間傳送，避免手機時鐘誤差 */
  deadlineInMs: number;
}

export type ClaimReason = 'NO_CARD' | 'NO_LINE' | 'COOLDOWN' | 'ROUND_FULL' | 'ALREADY_WON' | 'NOT_RUNNING';

export interface ClaimLog {
  at: number;
  playerId: string;
  nickname: string;
  table?: string;
  ok: boolean;
  reason?: ClaimReason;
  rank?: number;
  lines?: number;
}

export interface PlayerSelf {
  playerId: string;
  nickname: string;
  table?: string;
  /** 本回合得獎資訊 */
  win?: { roundId: string; rank: number; code: string };
  /** 本場次是否已得過獎（oneWinPerSession） */
  wonInSession: boolean;
  /** 剩餘冷卻毫秒（0 = 可提交） */
  cooldownMs: number;
}

export interface PlayerView {
  role: 'player';
  phase: SessionPhase;
  round: RoundInfo | null;
  /** 本回合卡片：25 格 row-major，中央為 0；本回合沒有卡（觀戰）時為 null */
  card: number[] | null;
  /** 已開出的號碼，依 seq 順序 */
  drawn: number[];
  lastSeq: number;
  spin: (SpinInfo & { youAreStopper: boolean }) | null;
  winners: PublicWinner[];
  me: PlayerSelf;
}

export interface DisplayView {
  role: 'display';
  phase: SessionPhase;
  round: RoundInfo | null;
  drawn: number[];
  lastSeq: number;
  /** 最近 10 個號碼（新到舊） */
  recent: DrawInfo[];
  spin: SpinInfo | null;
  winners: PublicWinner[];
  onlineCount: number;
}

export interface FlaggedPlayer {
  playerId: string;
  nickname: string;
  table?: string;
  invalidClaims: number;
}

export interface RoundSummary extends RoundInfo {
  drawCount: number;
  winners: HostWinner[];
}

export interface HostView {
  role: 'host';
  phase: SessionPhase;
  round: RoundInfo | null;
  drawn: number[];
  lastSeq: number;
  recent: DrawInfo[];
  spin: SpinInfo | null;
  /** 本回合得獎者（含驗證碼） */
  winners: HostWinner[];
  onlineCount: number;
  registeredCount: number;
  /** 最近的提交紀錄（新到舊，最多 100 筆） */
  claims: ClaimLog[];
  flagged: FlaggedPlayer[];
  rounds: RoundSummary[];
}

export type AnyView = PlayerView | DisplayView | HostView;

/* ───────────── WebSocket 協定 ───────────── */

export type HostCmd =
  | { op: 'createRound'; title: string; prize?: string; winnerLimit: number; linesRequired: number }
  | { op: 'startRound' }
  | { op: 'spin' }
  | { op: 'forceStop' }
  | { op: 'closeRound' }
  | { op: 'pause' }
  | { op: 'resume' }
  | { op: 'endSession' }
  | { op: 'exportResults' };

export type ClientMsg =
  | { t: 'hello'; v: 1; role: 'player'; token?: string; nickname?: string; table?: string }
  | { t: 'hello'; v: 1; role: 'host'; adminToken: string }
  | { t: 'hello'; v: 1; role: 'display' }
  | { t: 'claim'; reqId: string }
  /**
   * 按停。index = 手指按下當下按停者畫面中央的格子序號（reelIndex）。
   * lagMs = 那個畫面落後送出時刻多少毫秒（影格時間到送出，含事件排隊）；伺服器最多採計 MAX_CLIENT_DISPLAY_LAG_MS。
   * 伺服器以 stopToleranceMs、clampStopIndex 驗證後，開出 reelNumberAt(index)。
   */
  | { t: 'stop'; reqId: string; spinId: string; index: number; lagMs?: number }
  | { t: 'resync' }
  | { t: 'ping' }
  | { t: 'host'; reqId: string; cmd: HostCmd };

export type ServerMsg =
  | { t: 'welcome'; role: 'player'; token: string; playerId: string; state: PlayerView }
  | { t: 'welcome'; role: 'host'; state: HostView }
  | { t: 'welcome'; role: 'display'; state: DisplayView }
  | { t: 'state'; state: AnyView }
  | ({ t: 'spin'; youAreStopper: boolean } & SpinInfo)
  | {
      t: 'draw';
      seq: number;
      number: number;
      by: DrawBy;
      spinId: string;
      stopperNickname?: string;
      /** 按停者實際停下的格子序號（reelIndex；僅 by='player' 時提供），前端用來把轉盤停在同一格 */
      index?: number;
    }
  | { t: 'claimResult'; reqId: string; ok: boolean; reason?: ClaimReason; rank?: number; code?: string; retryAfterMs?: number }
  | { t: 'winner'; winner: PublicWinner }
  | { t: 'roundClosed'; roundId: string; reason: RoundClosedReason; winners: PublicWinner[] }
  | { t: 'hostResult'; reqId: string; ok: boolean; error?: string; csv?: string }
  | { t: 'error'; code: ErrorCode; message: string; reqId?: string }
  | { t: 'pong' };

export type ErrorCode =
  | 'BAD_MESSAGE'
  | 'TOO_LARGE'
  | 'RATE_LIMITED'
  | 'NOT_HELLO'
  | 'BAD_VERSION'
  | 'NEED_REGISTER'
  | 'BAD_TOKEN'
  | 'BAD_NICKNAME'
  | 'SERVER_FULL'
  | 'FORBIDDEN'
  | 'LOCKED'
  | 'NOT_STOPPER'
  | 'NO_SPIN'
  | 'INVALID_STATE'
  | 'INTERNAL';

/** GET /status 回應（首頁用，不含任何個資） */
export interface StatusResponse {
  phase: SessionPhase;
  online: number;
  roundTitle?: string;
}
