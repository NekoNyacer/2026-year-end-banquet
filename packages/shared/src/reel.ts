/**
 * 轉盤數學（前後端共用，純函式）。
 *
 * 轉盤是一條循環的號碼帶：numbers[0], numbers[1], … numbers[n-1], numbers[0] …
 * 位置 pos(t) 以「號碼格數」為單位，隨時間單調遞增；速度在 (1±wobble)/itemMs 之間平滑擺盪，
 * 讓按停者能看見號碼、有機會瞄準，但無法單靠固定節奏抓時機。
 *
 *   pos(t) = [ t + (w·P / 2π) · ( sin(2πt/P + φ) − sin φ ) ] / itemMs
 *   pos'(t) = (1 + w·cos(2πt/P + φ)) / itemMs  >  0   （w < 1）
 *
 * 位於畫面中央的號碼 = numbers[ floor(pos) mod n ]。
 */
import { MAX_CLIENT_DISPLAY_LAG_MS, MIN_STOP_LAG_TOLERANCE_MS } from './constants';

export interface ReelMotion {
  /** 平均每格毫秒數 */
  itemMs: number;
  /** 速度擺盪幅度，0 ≤ wobble < 1 */
  wobble: number;
  /** 擺盪週期（毫秒） */
  periodMs: number;
  /** 起始相位（弧度），每次轉盤隨機 */
  phase: number;
}

export interface ReelParams extends ReelMotion {
  /** 本次轉盤的候選號碼（= 尚未開出的號碼，順序已隨機打亂） */
  numbers: number[];
}

const TAU = Math.PI * 2;

/** 轉動 elapsedMs 毫秒後的連續位置（單位：格） */
export function reelPosition(m: ReelMotion, elapsedMs: number): number {
  const t = Math.max(0, elapsedMs);
  const w = m.wobble;
  const P = m.periodMs;
  const wobbleTerm = w === 0 ? 0 : ((w * P) / TAU) * (Math.sin((TAU * t) / P + m.phase) - Math.sin(m.phase));
  return (t + wobbleTerm) / m.itemMs;
}

/** 轉動 elapsedMs 毫秒後位於中央的格子序號（單調遞增的整數，不取模） */
export function reelIndex(m: ReelMotion, elapsedMs: number): number {
  return Math.floor(reelPosition(m, elapsedMs));
}

/** 第 index 格（可大於 n，會循環）的號碼 */
export function reelNumberAt(p: Pick<ReelParams, 'numbers'>, index: number): number {
  const n = p.numbers.length;
  if (n === 0) throw new Error('empty reel');
  const i = ((Math.floor(index) % n) + n) % n;
  return p.numbers[i]!;
}

/** 瞬時速度（格／毫秒），用於前端動態模糊強度 */
export function reelSpeed(m: ReelMotion, elapsedMs: number): number {
  const t = Math.max(0, elapsedMs);
  return (1 + m.wobble * Math.cos((TAU * t) / m.periodMs + m.phase)) / m.itemMs;
}

/**
 * 伺服器端：這次按停的延遲容忍窗（毫秒）。
 *   clamp( RTT×1.5 + 250 + min(回報的畫面延遲, maxClientLagMs), minMs, maxMs )
 * 還沒量到 RTT 時用 maxMs。
 */
export function stopToleranceMs(
  rttMs: number | null,
  clientLagMs: number | undefined,
  maxMs: number,
  minMs = MIN_STOP_LAG_TOLERANCE_MS,
  maxClientLagMs = MAX_CLIENT_DISPLAY_LAG_MS,
): number {
  if (rttMs === null) return maxMs;
  const lag = Number.isFinite(clientLagMs) ? Math.min(Math.max(0, clientLagMs!), maxClientLagMs) : 0;
  return Math.min(maxMs, Math.max(minMs, Math.round(rttMs * 1.5 + 250 + lag)));
}

/**
 * 伺服器端：把按停者回報的格子序號夾到可接受的延遲窗內。
 * 誠實的客戶端在收到 spin 時才開始計時，因此它看到的位置一定「落後」伺服器；
 * 合法範圍 = [ index(now − tolerance), index(now) ]。
 */
export function clampStopIndex(m: ReelMotion, serverElapsedMs: number, toleranceMs: number, requested: number): number {
  const max = reelIndex(m, serverElapsedMs);
  const min = reelIndex(m, Math.max(0, serverElapsedMs - toleranceMs));
  if (!Number.isFinite(requested)) return max;
  const r = Math.floor(requested);
  return Math.min(max, Math.max(min, r));
}
