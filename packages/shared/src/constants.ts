/** 協定版本（hello.v 必須等於此值） */
export const PROTOCOL_VERSION = 1 as const;

/** 客戶端單則訊息上限（bytes） */
export const MAX_CLIENT_MSG_BYTES = 4096;

/** 客戶端心跳週期 */
export const HEARTBEAT_MS = 25_000;

/** 賓果號碼範圍：B/I/N/G/O 各 15 個號碼，共 1–75 [待確認] */
export const BINGO_COLUMNS = ['B', 'I', 'N', 'G', 'O'] as const;
export const BINGO_COL_SIZE = 15;
export const BINGO_MAX_NUMBER = BINGO_COLUMNS.length * BINGO_COL_SIZE;
/** 卡片：5×5，以列為主（row-major）攤平成 25 格，中央（index 12）為免費格，值為 0 */
export const CARD_SIZE = 5;
export const CARD_CELLS = CARD_SIZE * CARD_SIZE;
export const FREE_CELL_INDEX = 12;
export const FREE_CELL_VALUE = 0;

export const NICKNAME_MAX = 12;
export const TABLE_MAX = 8;

/**
 * 轉盤預設參數（可由環境變數覆寫）。
 * - itemMs：平均每個號碼在中央停留的毫秒數（越小越快、越難停準）
 * - wobble：速度忽快忽慢的幅度（0 = 等速；0.45 = 速度在 55%～145% 間擺盪）
 * - periodMs：快慢擺盪一次的週期
 */
export const DEFAULT_REEL = { itemMs: 110, wobble: 0.45, periodMs: 2300 } as const;

/**
 * 伺服器接受按停者回報之號碼位置的「延遲容忍窗」：
 * 回報的位置必須落在伺服器時間 [now - STOP_LAG_TOLERANCE_MS, now] 之間轉過的號碼，
 * 超出範圍則夾到窗內最近的位置（防止竄改封包任意指定號碼）。
 */
export const DEFAULT_STOP_LAG_TOLERANCE_MS = 1200;

/** 容忍窗下限：RTT 很小時，仍保留這麼多毫秒給手機的事件處理與畫面延遲 */
export const MIN_STOP_LAG_TOLERANCE_MS = 400;

/**
 * 按停者回報「看到的畫面落後送出時多少毫秒」（stop.lagMs）時，伺服器最多採計的值。
 * 手機卡頓時畫面上是較舊的影格、事件也可能排隊；採計後按停者仍會停在看到的號碼。
 * 竄改的手機最多也只能把容忍窗放寬這麼多，且總長不超過 STOP_LAG_TOLERANCE_MS。
 */
export const MAX_CLIENT_DISPLAY_LAG_MS = 500;

export function columnOf(n: number): number {
  return Math.floor((n - 1) / BINGO_COL_SIZE);
}

export function columnLetter(n: number): string {
  return BINGO_COLUMNS[columnOf(n)] ?? '?';
}
