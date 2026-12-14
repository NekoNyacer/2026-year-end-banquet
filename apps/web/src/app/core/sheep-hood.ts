import type { PhotoTransform } from './photo';
import type { PhotoFace, PhotoPoint } from './photo-faces';
import type { PhotoFrameClearance } from './photo-frame-clearance';
import { fitHead, type FittedHead } from './sheep-hood-layout';
import type { PhotoRect } from './photo-frame-clearance';

/** 頭套風格：flat＝標準平面羊 D（細咖啡描邊）；3d＝跟 3D 模型一樣的立體羊毛（柔和陰影、無描邊）。 */
export type SheepHoodStyle = 'flat' | '3d';

export class SheepHoodRenderer {
  private readonly layer = document.createElement('canvas');
  private readonly fleeceTiles = new WeakMap<HTMLImageElement, HTMLCanvasElement>();

  draw(
    target: CanvasRenderingContext2D,
    hood: HTMLImageElement,
    faces: readonly PhotoFace[],
    transform: PhotoTransform,
    clearance?: PhotoFrameClearance,
    mirrored = false,
    style: SheepHoodStyle = 'flat',
  ): void {
    if (!faces.length) return;
    const { width, height } = target.canvas;
    if (this.layer.width !== width || this.layer.height !== height) {
      this.layer.width = width;
      this.layer.height = height;
    }
    const layer = this.layer.getContext('2d')!;
    layer.clearRect(0, 0, width, height);
    layer.save();
    layer.setTransform(transform.scale, 0, 0, transform.scale, transform.x, transform.y);

    const heads = faces.map(fitHead);
    const output = { w: width, h: height };
    // 先畫耳朵（在羊毛後面），再畫圓蓬蓬的頭套蓋住耳根，最後挖臉
    for (const head of heads) {
      layer.save();
      layer.translate(head.face.x, head.face.y);
      layer.rotate(head.face.angle);
      const shape = hoodShape(head);
      for (const ear of placeEars(shape, transform, output, clearance, mirrored)) this.drawEar(layer, ear, shape, style);
      layer.restore();
    }
    for (const head of heads) {
      layer.save();
      layer.translate(head.face.x, head.face.y);
      layer.rotate(head.face.angle);
      this.drawCap(layer, hood, head, hoodShape(head), style);
      layer.restore();
    }

    // Cut openings after every hood is drawn so overlaps never obscure another face.
    layer.globalCompositeOperation = 'destination-out';
    for (const { outline, head } of faces) {
      const opening = this.trace(head?.opening ?? outline);
      layer.fill(opening);
    }
    layer.restore();
    target.drawImage(this.layer, 0, 0);
  }

  /** 照標準平面羊 D：圓蓬蓬的羊毛頭，邊緣一圈小羊毛團，整圈包住臉（含下巴），細咖啡色外框。 */
  private drawCap(ctx: CanvasRenderingContext2D, hood: HTMLImageElement, { face }: FittedHead, shape: HoodShape, style: SheepHoodStyle): void {
    const body = puffPath(shape, 0);
    const flat = style === 'flat';
    if (flat) {
      ctx.fillStyle = '#6e4832';
      ctx.fill(puffPath(shape, face.width * 0.016));
    } else {
      ctx.save();
      ctx.shadowColor = 'rgb(120 84 60 / 0.4)';
      ctx.shadowBlur = face.width * 0.06;
      ctx.shadowOffsetY = face.width * 0.02;
      ctx.fillStyle = '#f7e6d4';
      ctx.fill(body);
      ctx.restore();
    }
    ctx.fillStyle = flat ? '#fff6ea' : '#f7e6d4';
    ctx.fill(body);
    let tile = this.fleeceTiles.get(hood);
    if (!tile) this.fleeceTiles.set(hood, tile = this.createFleeceTile(hood));
    const fleece = ctx.createPattern(tile, 'repeat');
    if (fleece) {
      const size = face.width * (flat ? 3.4 : 2.2);
      fleece.setTransform(new DOMMatrix().translate(shape.cx - shape.rx, shape.cy - shape.ry).scale(size / tile.width, size / tile.height));
      ctx.save();
      ctx.globalAlpha = flat ? 0.6 : 1; // 平面版羊毛紋理淡一點，接近 D 羊乾淨的頭毛
      ctx.fillStyle = fleece;
      ctx.fill(body);
      ctx.restore();
    }
    if (!flat) {
      // 立體感：左上亮、外緣暗
      const g = ctx.createRadialGradient(shape.cx - shape.rx * 0.3, shape.cy - shape.ry * 0.45, shape.rx * 0.1, shape.cx, shape.cy, Math.max(shape.rx, shape.ry) * 1.1);
      g.addColorStop(0, 'rgb(255 255 255 / 0.28)');
      g.addColorStop(0.55, 'rgb(255 255 255 / 0)');
      g.addColorStop(1, 'rgb(150 100 70 / 0.28)');
      ctx.fillStyle = g;
      ctx.fill(body);
    }
  }

  private createFleeceTile(hood: HTMLImageElement): HTMLCanvasElement {
    const tile = document.createElement('canvas');
    const w = Math.round(hood.naturalWidth * 0.45);
    const h = Math.round(hood.naturalHeight * 0.44);
    tile.width = w * 2;
    tile.height = h * 2;
    const ctx = tile.getContext('2d')!;
    for (const dx of [0, 1]) {
      for (const dy of [0, 1]) {
        ctx.setTransform(1 - 2 * dx, 0, 0, 1 - 2 * dy, dx * 2 * w, dy * 2 * h);
        ctx.drawImage(hood, hood.naturalWidth * 0.275, hood.naturalHeight * 0.31, w, h, 0, 0, w, h);
      }
    }
    return tile;
  }

  /** 平面插畫羊耳：往外側、微微下垂的葉形，奶油白外圈、粉紅內耳、咖啡色細框。 */
  private drawEar(ctx: CanvasRenderingContext2D, ear: HoodEar, { face }: HoodShape, style: SheepHoodStyle): void {
    const len = face.width * 0.62 * ear.scale;
    const thick = face.width * 0.30 * ear.scale;
    ctx.save();
    ctx.translate(ear.x, ear.y);
    ctx.scale(ear.side, 1);
    ctx.rotate(ear.tilt);
    const leaf = (l: number, t: number, x0: number): Path2D => {
      const p = new Path2D();
      p.moveTo(x0, -t / 2);
      p.bezierCurveTo(x0 + l * 0.45, -t * 0.75, x0 + l * 0.9, -t * 0.35, x0 + l, 0);
      p.bezierCurveTo(x0 + l * 0.9, t * 0.35, x0 + l * 0.45, t * 0.7, x0, t / 2);
      p.closePath();
      return p;
    };
    if (style === 'flat') {
      const lw = face.width * 0.016;
      ctx.fillStyle = '#6e4832';
      ctx.fill(leaf(len + lw * 1.6, thick + lw * 2, -thick * 0.2 - lw * 0.4));
      ctx.fillStyle = '#fff3e4';
      ctx.fill(leaf(len, thick, -thick * 0.2));
      ctx.fillStyle = '#f4a6a8';
      ctx.fill(leaf(len * 0.68, thick * 0.52, thick * 0.12));
      ctx.fillStyle = 'rgb(226 128 134 / 0.55)';
      ctx.fill(leaf(len * 0.45, thick * 0.22, thick * 0.2));
    } else {
      // 3D：漸層上色 + 柔和陰影，跟 3D 模型的耳朵一樣是粉嫩的立體質感
      ctx.save();
      ctx.shadowColor = 'rgb(120 84 60 / 0.35)';
      ctx.shadowBlur = face.width * 0.04;
      const outer = ctx.createLinearGradient(0, -thick / 2, 0, thick / 2);
      outer.addColorStop(0, '#fff4ea');
      outer.addColorStop(1, '#e9cdb8');
      ctx.fillStyle = outer;
      ctx.fill(leaf(len, thick, -thick * 0.2));
      ctx.restore();
      const inner = ctx.createRadialGradient(len * 0.35, 0, 0, len * 0.35, 0, len * 0.45);
      inner.addColorStop(0, '#f08f98');
      inner.addColorStop(1, '#f7b9bb');
      ctx.fillStyle = inner;
      ctx.fill(leaf(len * 0.68, thick * 0.52, thick * 0.12));
    }
    ctx.restore();
  }

  private trace(outline: readonly PhotoPoint[]): Path2D {
    const path = new Path2D();
    const first = outline[0];
    const last = outline.at(-1);
    if (!first || !last) return path;
    path.moveTo((first.x + last.x) / 2, (first.y + last.y) / 2);
    for (const [index, current] of outline.entries()) {
      const next = outline[index + 1] ?? first;
      path.quadraticCurveTo(current.x, current.y, (current.x + next.x) / 2, (current.y + next.y) / 2);
    }
    path.closePath();
    return path;
  }
}

interface HoodShape { face: PhotoFace; cx: number; cy: number; rx: number; ry: number }

/** 頭套外形：比頭髮輪廓再大一圈的圓形，下緣包到下巴下面。 */
function hoodShape({ face, profile }: FittedHead): HoodShape {
  const crown = profile[0].y;
  const chin = profile[profile.length - 1].y;
  const half = Math.max(...profile.map((row) => Math.max(-row.left, row.right)));
  const top = Math.min(crown, -face.height * 0.72) - face.height * 0.06;
  const bottom = Math.max(chin, face.height * 0.5) + face.height * 0.16;
  const rx = Math.max(half * 1.0, face.width * 0.74);
  return { face, cx: 0, cy: (top + bottom) / 2, rx, ry: (bottom - top) / 2 };
}

/** 橢圓 + 沿邊一圈羊毛團（圓），grow 用來做外框。 */
function puffPath({ face, cx, cy, rx, ry }: HoodShape, grow: number): Path2D {
  const path = new Path2D();
  const puff = face.width * 0.17;
  path.ellipse(cx, cy, rx - puff * 0.35 + grow, ry - puff * 0.35 + grow, 0, 0, Math.PI * 2);
  const count = 18;
  for (let i = 0; i < count; i++) {
    const t = (i / count) * Math.PI * 2 + 0.09;
    const r = puff * (i % 2 ? 0.86 : 1) + grow;
    const x = cx + Math.cos(t) * (rx - puff * 0.55);
    const y = cy + Math.sin(t) * (ry - puff * 0.55);
    path.moveTo(x + r, y);
    path.arc(x, y, r, 0, Math.PI * 2);
  }
  return path;
}

/** 耳朵往上翹的角度（弧度，負值朝上）與耳根在頭套上的位置角。 */
const EAR_TILT = -0.42;
const EAR_ROOT = 0.55;

interface HoodEar { x: number; y: number; side: -1 | 1; scale: number; tilt: number }

/** 耳朵掛在頭套上側兩邊；碰到相框裝飾或畫面邊緣就先改成更往上翹、再縮小，都放不下才省略（不藏到相框後面）。 */
function placeEars(
  shape: HoodShape, transform: PhotoTransform, output: { w: number; h: number },
  clearance: PhotoFrameClearance | undefined, mirrored: boolean,
): HoodEar[] {
  const { face } = shape;
  const cos = Math.cos(face.angle), sin = Math.sin(face.angle);
  const toPhoto = (x: number, y: number) => ({ x: face.x + x * cos - y * sin, y: face.y + x * sin + y * cos });
  const ears: HoodEar[] = [];
  for (const side of [-1, 1] as const) {
    search: for (const tilt of [EAR_TILT, EAR_TILT - 0.5]) for (const scale of [1, 0.82, 0.66, 0.5]) {
      // 耳根在頭套上側約 10 點／2 點鐘方向，往外上方翹（照 D 羊）
      const x = side * shape.rx * Math.cos(EAR_ROOT) * 0.9;
      const y = shape.cy - shape.ry * Math.sin(EAR_ROOT) * 0.9;
      const len = face.width * 0.62 * scale;
      const dx = Math.cos(tilt) * side, dy = Math.sin(tilt);
      const tip = toPhoto(x + dx * len, y + dy * len);
      const mid = toPhoto(x + dx * len * 0.5, y + dy * len * 0.5);
      const pts = [tip, mid, toPhoto(x, y - len * 0.2), toPhoto(x, y + len * 0.2)].map((p) => {
        const px = transform.x + p.x * transform.scale;
        return { x: mirrored ? output.w - px : px, y: transform.y + p.y * transform.scale };
      });
      const rect: PhotoRect = {
        left: Math.min(...pts.map((p) => p.x)), top: Math.min(...pts.map((p) => p.y)),
        right: Math.max(...pts.map((p) => p.x)), bottom: Math.max(...pts.map((p) => p.y)),
      };
      const inside = rect.left >= 0 && rect.top >= 0 && rect.right <= output.w && rect.bottom <= output.h;
      if (inside && (!clearance || clearance.isClear(rect, output))) { ears.push({ x, y, side, scale, tilt }); break search; }
    }
  }
  return ears;
}
