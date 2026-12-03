/**
 * 產生吉祥物相框的 placeholder 透明 PNG（規格 §5.7）。
 * 正式素材到位後，替換 apps/web/src/assets/frames/ 下的 PNG 與 frames.json 即可。
 *
 * 用法：npx tsx scripts/make-placeholder-frame.ts [輸出路徑] [寬] [高]
 * 預設：apps/web/src/assets/frames/yangji-1.png 1080 1440
 *
 * 只用 Node 內建 zlib 編碼 PNG，不需額外套件。
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

type RGBA = [number, number, number, number];

const out = resolve(process.argv[2] ?? 'apps/web/src/assets/frames/yangji-1.png');
const W = Number(process.argv[3] ?? 1080);
const H = Number(process.argv[4] ?? 1440);

const px = new Uint8Array(W * H * 4); // 全透明

function blend(x: number, y: number, [r, g, b, a]: RGBA): void {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 4;
  const sa = a / 255;
  const da = px[i + 3]! / 255;
  const oa = sa + da * (1 - sa);
  if (oa === 0) return;
  px[i] = Math.round((r * sa + px[i]! * da * (1 - sa)) / oa);
  px[i + 1] = Math.round((g * sa + px[i + 1]! * da * (1 - sa)) / oa);
  px[i + 2] = Math.round((b * sa + px[i + 2]! * da * (1 - sa)) / oa);
  px[i + 3] = Math.round(oa * 255);
}

function fillRect(x0: number, y0: number, w: number, h: number, c: RGBA): void {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) blend(x, y, c);
}

/** 圓角矩形外框（寬 t） */
function roundRectRing(x0: number, y0: number, w: number, h: number, rad: number, t: number, c: RGBA): void {
  const inside = (x: number, y: number, ix: number, iy: number, iw: number, ih: number, r: number) => {
    if (x < ix || y < iy || x >= ix + iw || y >= iy + ih) return false;
    const cx = Math.min(Math.max(x, ix + r), ix + iw - r);
    const cy = Math.min(Math.max(y, iy + r), iy + ih - r);
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };
  for (let y = y0; y < y0 + h; y++)
    for (let x = x0; x < x0 + w; x++)
      if (inside(x, y, x0, y0, w, h, rad) && !inside(x, y, x0 + t, y0 + t, w - 2 * t, h - 2 * t, Math.max(0, rad - t))) blend(x, y, c);
}

function triangle(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, c: RGBA): void {
  const minX = Math.floor(Math.min(ax, bx, cx));
  const maxX = Math.ceil(Math.max(ax, bx, cx));
  const minY = Math.floor(Math.min(ay, by, cy));
  const maxY = Math.ceil(Math.max(ay, by, cy));
  const s = (px1: number, py1: number, px2: number, py2: number, px3: number, py3: number) => (px1 - px3) * (py2 - py3) - (px2 - px3) * (py1 - py3);
  for (let y = minY; y <= maxY; y++)
    for (let x = minX; x <= maxX; x++) {
      const d1 = s(x, y, ax, ay, bx, by);
      const d2 = s(x, y, bx, by, cx, cy);
      const d3 = s(x, y, cx, cy, ax, ay);
      const neg = d1 < 0 || d2 < 0 || d3 < 0;
      const pos = d1 > 0 || d2 > 0 || d3 > 0;
      if (!(neg && pos)) blend(x, y, c);
    }
}

/** 5×7 點陣字（只含需要的字母） */
const FONT: Record<string, string[]> = {
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

function text(str: string, x0: number, y0: number, scale: number, c: RGBA): void {
  let x = x0;
  for (const ch of str) {
    const g = FONT[ch] ?? FONT[' ']!;
    g.forEach((row, ry) => [...row].forEach((bit, rx) => bit === '1' && fillRect(x + rx * scale, y0 + ry * scale, scale, scale, c)));
    x += 6 * scale;
  }
}
const textWidth = (str: string, scale: number) => str.length * 6 * scale - scale;

// ── 繪製 ──
const GOLD: RGBA = [245, 183, 93, 255];
const NAVY: RGBA = [37, 53, 87, 235];
const RED: RGBA = [221, 64, 59, 255];
const WHITE: RGBA = [255, 255, 255, 255];
const BUNTING: RGBA[] = [RED, GOLD, [49, 96, 92, 255], [168, 47, 49, 255]];

const m = Math.round(W * 0.035);
roundRectRing(m, m, W - 2 * m, H - 2 * m, Math.round(W * 0.04), Math.round(W * 0.022), GOLD);

// 左上斜掛彩旗
const flags = 9;
for (let i = 0; i < flags; i++) {
  const t0 = i / flags;
  const t1 = (i + 0.8) / flags;
  const line = (t: number): [number, number] => [t * W * 0.75, H * 0.16 - t * H * 0.15];
  const [ax, ay] = line(t0);
  const [bx, by] = line(t1);
  const len = W * 0.07;
  triangle(ax, ay, bx, by, (ax + bx) / 2 + len * 0.15, (ay + by) / 2 + len, BUNTING[i % BUNTING.length]!);
}

// 右下標籤：PLACEHOLDER
const label = 'PLACEHOLDER';
const scale = Math.max(4, Math.round(W / 120));
const tw = textWidth(label, scale);
const lw = tw + scale * 8;
const lh = 7 * scale + scale * 8;
const lx = W - m - lw - Math.round(W * 0.04);
const ly = H - m - lh - Math.round(W * 0.04);
fillRect(lx, ly, lw, lh, NAVY);
text(label, lx + scale * 4, ly + scale * 4, scale, WHITE);

// 左下占位：吉祥物位置示意（半透明圓）
const r0 = Math.round(W * 0.2);
const cx0 = Math.round(W * 0.16);
const cy0 = Math.round(H * 0.82);
for (let y = cy0 - r0; y <= cy0 + r0; y++)
  for (let x = cx0 - r0; x <= cx0 + r0; x++) if ((x - cx0) ** 2 + (y - cy0) ** 2 <= r0 * r0) blend(x, y, [243, 220, 191, 200]);
text('PLACEHOLDER', cx0 - Math.round(textWidth('PLACEHOLDER', 3) / 2), cy0 - 10, 3, NAVY);

// ── PNG 編碼 ──
function crc32(buf: Uint8Array): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}
function chunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), Buffer.from(data)]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
const raw = Buffer.alloc((W * 4 + 1) * H);
for (let y = 0; y < H; y++) {
  raw[y * (W * 4 + 1)] = 0;
  Buffer.from(px.buffer, y * W * 4, W * 4).copy(raw, y * (W * 4 + 1) + 1);
}
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', new Uint8Array(0)),
]);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, png);
console.log(`wrote ${out} (${W}×${H}, ${(png.length / 1024).toFixed(0)} KB)`);
