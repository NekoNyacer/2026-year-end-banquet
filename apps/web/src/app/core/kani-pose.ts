import type { Size } from './photo';

/**
 * 拍照頁的卡尼站在畫面的哪裡（純函式）。用比例而不是像素，預覽和輸出的照片才會一致。
 * 座標以「照片」為準（不鏡像）；自拍預覽是鏡像的，由頁面換算。
 */
export interface KaniPose {
  /** 腳的位置：佔畫面寬、高的比例（0 = 左／上） */
  x: number;
  y: number;
  /** 身高佔畫面高的比例 */
  size: number;
}

/** 去背圖涵蓋的範圍（公尺；原點在兩腳中間，卡尼約 1 公尺高），左右留給影子和探頭 */
export const KANI_SPRITE = { left: -0.95, right: 0.95, top: 1.25, bottom: -0.2 };

/** 去背圖在畫面上的位置（像素） */
export function kaniRect(p: KaniPose, view: Size): { x: number; y: number; w: number; h: number } {
  const metre = p.size * view.h;
  const s = KANI_SPRITE;
  return { x: p.x * view.w + s.left * metre, y: p.y * view.h - s.top * metre, w: (s.right - s.left) * metre, h: (s.top - s.bottom) * metre };
}

export const KANI_START: KaniPose = { x: 0.68, y: 0.74, size: 0.34 };
export const KANI_MIN_SIZE = 0.1;
export const KANI_MAX_SIZE = 1.4;

const between = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** 可以站到畫面邊緣或只露上半身，但不會整隻跑出畫面 */
export function clampKani(p: KaniPose): KaniPose {
  const size = between(p.size, KANI_MIN_SIZE, KANI_MAX_SIZE);
  return { x: between(p.x, 0, 1), y: between(p.y, size * 0.4, 1 + size * 0.6), size };
}

/** 照片座標上的一點（比例）有沒有碰到卡尼；太小時放寬，手指才點得到 */
export function hitsKani(p: KaniPose, x: number, y: number, view: Size): boolean {
  const height = p.size * view.h;
  const halfW = Math.max(height * 0.42, 32);
  return Math.abs(x - p.x) * view.w <= halfW && (y - p.y) * view.h <= 16 && (p.y - y) * view.h <= Math.max(height * 1.05, 64);
}

export interface Point {
  x: number;
  y: number;
}

/** 手指移動（螢幕像素）→ 新的位置。一指移動；兩指移動＋縮放。mirrored＝自拍的鏡像預覽 */
export function dragKani(p: KaniPose, before: Point[], after: Point[], view: Size, mirrored: boolean): KaniPose {
  const [a, b] = before;
  const [c, d] = after;
  if (!a || !c) return p;
  const flip = mirrored ? -1 : 1;
  const mid = (m: Point, n?: Point) => (n ? { x: (m.x + n.x) / 2, y: (m.y + n.y) / 2 } : m);
  const from = mid(a, b);
  const to = mid(c, d);
  const next = { ...p, x: p.x + (flip * (to.x - from.x)) / view.w, y: p.y + (to.y - from.y) / view.h };
  if (b && d) {
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    if (dist > 0) next.size *= Math.hypot(d.x - c.x, d.y - c.y) / dist;
  }
  return clampKani(next);
}
