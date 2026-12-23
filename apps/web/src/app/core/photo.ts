/**
 * 相框合成的座標計算（純函式）。座標系＝輸出畫布像素（例如 1080×1440）。
 * 相片以 (x, y) 為左上角、縮放 scale 繪製；必須永遠蓋滿畫布（不露出空白）。
 */
export interface PhotoTransform {
  scale: number;
  x: number;
  y: number;
}

export interface Size {
  w: number;
  h: number;
}

/** 剛好蓋滿畫布並置中（object-fit: cover） */
export function coverTransform(photo: Size, out: Size): PhotoTransform {
  const scale = Math.max(out.w / photo.w, out.h / photo.h);
  return { scale, x: (out.w - photo.w * scale) / 2, y: (out.h - photo.h * scale) / 2 };
}

/** 限制縮放範圍（cover ~ cover×maxZoom）並確保相片蓋滿畫布 */
export function clampTransform(t: PhotoTransform, photo: Size, out: Size, maxZoom = 4): PhotoTransform {
  const min = coverTransform(photo, out).scale;
  const scale = Math.min(min * maxZoom, Math.max(min, t.scale));
  const w = photo.w * scale;
  const h = photo.h * scale;
  return {
    scale,
    x: Math.min(0, Math.max(out.w - w, t.x)),
    y: Math.min(0, Math.max(out.h - h, t.y)),
  };
}

/** 以畫布上的點 (cx, cy) 為中心縮放 factor 倍 */
export function zoomAt(t: PhotoTransform, factor: number, cx: number, cy: number): PhotoTransform {
  const scale = t.scale * factor;
  return { scale, x: cx - (cx - t.x) * factor, y: cy - (cy - t.y) * factor };
}

/** 長邊不超過 maxLong（避免低階手機記憶體不足），維持比例 */
export function limitLongSide(size: Size, maxLong = 2048): Size {
  const long = Math.max(size.w, size.h);
  if (long <= maxLong) return size;
  const k = maxLong / long;
  return { w: Math.round(size.w * k), h: Math.round(size.h * k) };
}

/** 輸出尺寸跟著預覽畫面的比例（所見即所得）：短邊 shortSide，長邊最多 maxLong */
export function outputSizeFor(view: Size, shortSide = 1080, maxLong = 2400): Size {
  const k = shortSide / Math.min(view.w, view.h);
  return limitLongSide({ w: Math.round(view.w * k), h: Math.round(view.h * k) }, maxLong);
}

/**
 * 左右滑動判斷（切換相框用）：+1＝下一個（手指向左滑）、-1＝上一個、0＝不算滑動。
 * 位移太短、或比較像上下滑動（垂直位移 × 1.5 超過水平位移）都不算。
 */
export function swipeStep(dx: number, dy: number, minDist = 48): -1 | 0 | 1 {
  if (Math.abs(dx) < minDist || Math.abs(dx) < Math.abs(dy) * 1.5) return 0;
  return dx < 0 ? 1 : -1;
}

/** 循環索引：-1 → 最後一個、n → 0 */
export function wrapIndex(i: number, n: number): number {
  return n > 0 ? ((i % n) + n) % n : 0;
}

/**
 * 確保 SVG 根元素有明確的 width／height（缺少或是百分比時補成 size）。
 * Illustrator 勾了「Responsive」匯出的 SVG 只有 viewBox，Safari／Firefox 用 drawImage 時可能畫不出來。
 */
export function withSvgSize(svg: string, size: Size): string {
  const m = /<svg\b[^>]*>/i.exec(svg);
  if (!m) return svg;
  let tag = m[0];
  for (const [name, value] of [['width', size.w], ['height', size.h]] as const) {
    const re = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
    const cur = re.exec(tag);
    const v = cur?.[1] ?? cur?.[2] ?? '';
    if (/\d/.test(v) && !v.includes('%')) continue; // 已有明確尺寸
    tag = cur ? tag.replace(re, ` ${name}="${value}"`) : tag.replace(/<svg\b/i, `<svg ${name}="${value}"`);
  }
  return svg.slice(0, m.index) + tag + svg.slice(m.index + m[0].length);
}

/** 分享前的告知文字（規格 §5.8） */
export const SHARE_NOTICE = [
  '用途：內部活動紀錄。',
  '僅指定工作人員可下載。',
  '線上保存七天後刪除。',
  '照片中若有其他入鏡者，請先取得對方同意。',
];
