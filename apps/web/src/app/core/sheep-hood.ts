import type { PhotoTransform } from './photo';
import type { PhotoFace, PhotoPoint } from './photo-faces';
import type { PhotoFrameClearance } from './photo-frame-clearance';
import { fitEars, fitHead, type FittedHead, type SheepEar } from './sheep-hood-layout';

export class SheepHoodRenderer {
  private readonly layer = document.createElement('canvas');
  private fleeceTile?: HTMLCanvasElement;

  draw(
    target: CanvasRenderingContext2D,
    hood: HTMLImageElement,
    faces: readonly PhotoFace[],
    transform: PhotoTransform,
    clearance?: PhotoFrameClearance,
    mirrored = false,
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
    for (const head of heads) {
      layer.save();
      layer.translate(head.face.x, head.face.y);
      layer.rotate(head.face.angle);
      this.drawCap(layer, hood, head);
      layer.restore();
    }
    const output = { w: width, h: height };
    for (const head of heads) {
      layer.save();
      layer.translate(head.face.x, head.face.y);
      layer.rotate(head.face.angle);
      for (const ear of fitEars(head, heads, transform, output, clearance, mirrored)) this.drawEar(layer, hood, ear);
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

  private drawCap(ctx: CanvasRenderingContext2D, hood: HTMLImageElement, { face, profile }: FittedHead): void {
    const left = Math.min(...profile.map((row) => row.left));
    const crown = profile[0];
    const chin = profile[profile.length - 1];
    const path = this.trace([
      { x: (crown.left + crown.right) / 2, y: crown.y - face.height * 0.025 },
      ...profile.map((row) => ({ x: row.left, y: row.y })),
      { x: (chin.left + chin.right) / 2, y: chin.y + face.height * 0.015 },
      ...[...profile].reverse().map((row) => ({ x: row.right, y: row.y })),
    ]);
    const tile = this.fleeceTile ??= this.createFleeceTile(hood);
    const fleece = ctx.createPattern(tile, 'repeat');
    ctx.fillStyle = '#f5d8b8';
    ctx.fill(path);
    if (fleece) {
      fleece.setTransform(new DOMMatrix().translate(left, crown.y).scale(face.width * 2.15 / tile.width, face.height * 1.7 / tile.height));
      ctx.fillStyle = fleece;
      ctx.fill(path);
    }
    ctx.strokeStyle = '#dbad71';
    ctx.lineWidth = face.width * 0.013;
    ctx.stroke(path);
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

  private drawEar(ctx: CanvasRenderingContext2D, hood: HTMLImageElement, ear: SheepEar): void {
    ctx.save();
    ctx.translate(ear.x, ear.y);
    ctx.scale(-ear.side * ear.width, ear.height);
    const clip = new Path2D();
    clip.moveTo(-0.5, -0.12);
    clip.bezierCurveTo(-0.35, -0.35, 0.1, -0.51, 0.33, -0.5);
    clip.bezierCurveTo(0.47, -0.5, 0.53, -0.33, 0.42, -0.12);
    clip.bezierCurveTo(0.31, 0.11, 0.4, 0.21, 0.23, 0.36);
    clip.bezierCurveTo(-0.08, 0.62, -0.45, 0.49, -0.5, 0.18);
    clip.closePath();
    ctx.clip(clip);
    const w = hood.naturalWidth;
    const h = hood.naturalHeight;
    ctx.drawImage(hood, w * 0.01, h * 0.202, w * 0.255, h * 0.223, -0.5, -0.5, 1, 1);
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
