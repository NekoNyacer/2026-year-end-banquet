import type { Size } from './photo';

export interface PhotoRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Summed alpha grid. Ear placement can query the whole footprint in constant time. */
export class PhotoFrameClearance {
  private readonly cols: number;
  private readonly rows: number;
  private readonly blocked: Uint32Array;

  constructor(layer: HTMLCanvasElement) {
    const canvas = document.createElement('canvas');
    this.cols = canvas.width = Math.ceil(layer.width / 6);
    this.rows = canvas.height = Math.ceil(layer.height / 6);
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(layer, 0, 0, this.cols, this.rows);
    const pixels = ctx.getImageData(0, 0, this.cols, this.rows).data;
    const stride = this.cols + 1;
    this.blocked = new Uint32Array(stride * (this.rows + 1));
    for (let y = 1; y <= this.rows; y++) {
      let rowHits = 0;
      for (let x = 1; x <= this.cols; x++) {
        if (pixels[((y - 1) * this.cols + x - 1) * 4 + 3] > 32) rowHits++;
        this.blocked[y * stride + x] = this.blocked[(y - 1) * stride + x] + rowHits;
      }
    }
  }

  isClear(rect: PhotoRect, output: Size): boolean {
    const left = Math.floor(rect.left / output.w * this.cols);
    const right = Math.ceil(rect.right / output.w * this.cols);
    const top = Math.floor(rect.top / output.h * this.rows);
    const bottom = Math.ceil(rect.bottom / output.h * this.rows);
    const stride = this.cols + 1;
    return this.blocked[bottom * stride + right] - this.blocked[bottom * stride + left]
      - this.blocked[top * stride + right] + this.blocked[top * stride + left] === 0;
  }
}
