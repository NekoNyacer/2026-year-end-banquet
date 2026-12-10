import type { ImageSegmenter, MPMask } from '@mediapipe/tasks-vision';
import type { Size } from './photo';
import type { PhotoFace, PhotoPoint } from './photo-faces';

export interface HeadCoverage {
  opening: readonly PhotoPoint[];
  profile: readonly HeadProfileRow[];
}

/** One horizontal cross-section of the upright head, in source pixels. */
export interface HeadProfileRow {
  y: number;
  left: number;
  right: number;
}

type WasmFileset = Parameters<typeof ImageSegmenter.createFromOptions>[0];

const HAIR = 1;
const HISTOGRAM_SIZE = 64;
const MAX_SIDE = 1.3;
const MAX_TOP = 1.5;
const MAX_BOTTOM = 0.55;
const HAIR_ROW_HEIGHT = 0.079;
const HAIR_ROWS = Math.ceil((MAX_TOP + MAX_BOTTOM) / HAIR_ROW_HEIGHT);
const CROWN_TOP = -0.80;
const TEMPLE_HEIGHT = -0.22;
const CHIN_BOTTOM = 0.565;

export function estimateHeadProfile(face: PhotoFace): readonly HeadProfileRow[] {
  return headProfile(face, []);
}

export class PhotoHeadCoverage {
  private usable = true;

  private constructor(private readonly segmenter: ImageSegmenter) {}

  static async create(runtime: WasmFileset): Promise<PhotoHeadCoverage> {
    const { ImageSegmenter } = await import('@mediapipe/tasks-vision');
    const segmenter = await ImageSegmenter.createFromOptions(runtime, {
      baseOptions: { modelAssetPath: new URL('assets/frames/hair-segmenter.tflite', document.baseURI).href },
      runningMode: 'IMAGE',
      outputCategoryMask: true,
      outputConfidenceMasks: false,
    });
    return new PhotoHeadCoverage(segmenter);
  }

  detect(input: HTMLCanvasElement, original: Size, faces: readonly PhotoFace[]): Array<HeadCoverage | undefined> {
    let coverage = faces.map<HeadCoverage | undefined>(() => undefined);
    if (!this.usable || !faces.length) return coverage;

    try {
      this.segmenter.segment(input, ({ categoryMask }) => {
        if (categoryMask) coverage = measureHair(categoryMask, original, faces);
      });
    } catch {
      this.usable = false;
    }
    return coverage;
  }

  close(): void {
    this.segmenter.close();
  }
}

function measureHair(mask: MPMask, original: Size, faces: readonly PhotoFace[]): Array<HeadCoverage | undefined> {
  const pixels = mask.getAsUint8Array();
  const scaleX = original.w / mask.width;
  const scaleY = original.h / mask.height;
  const measurements = faces.map((face) => ({
    face,
    cos: Math.cos(face.angle),
    sin: Math.sin(face.angle),
    hairRows: Array.from({ length: HAIR_ROWS }, () => new Uint32Array(HISTOGRAM_SIZE)),
    hairRowCounts: new Uint32Array(HAIR_ROWS),
    count: 0,
  }));

  for (let row = 0; row < mask.height; row++) {
    const absoluteY = (row + 0.5) * scaleY;
    const offset = row * mask.width;
    for (let col = 0; col < mask.width; col++) {
      if (pixels[offset + col] !== HAIR) continue;

      const absoluteX = (col + 0.5) * scaleX;
      let closest: (typeof measurements)[number] | undefined;
      let distance = Infinity;
      let faceX = 0;
      let faceY = 0;
      for (const current of measurements) {
        const { face, cos, sin } = current;
        const dx = absoluteX - face.x;
        const dy = absoluteY - face.y;
        const x = (dx * cos + dy * sin) / face.width;
        const y = (-dx * sin + dy * cos) / face.height;
        // Include curls down to the jaw without pulling the cap towards shoulder-length hair.
        if (Math.abs(x) >= MAX_SIDE || y <= -MAX_TOP || y >= MAX_BOTTOM) continue;
        const score = x * x + (y + 0.35) ** 2;
        if (score >= distance) continue;
        closest = current;
        distance = score;
        faceX = x;
        faceY = y;
      }
      if (!closest) continue;

      const xBucket = Math.min(HISTOGRAM_SIZE - 1, Math.floor((faceX + MAX_SIDE) / (2 * MAX_SIDE) * HISTOGRAM_SIZE));
      const profileRow = Math.min(HAIR_ROWS - 1, Math.floor((faceY + MAX_TOP) / HAIR_ROW_HEIGHT));
      closest.hairRows[profileRow]![xBucket]!++;
      closest.hairRowCounts[profileRow]!++;
      closest.count++;
    }
  }

  return measurements.map(({ face, hairRows, hairRowCounts, count }) => {
    const facePixelArea = face.width / scaleX * (face.height / scaleY);
    if (count < Math.max(6, facePixelArea * 0.06)) return undefined;

    // Ignore isolated classifications at the margins of each band before sizing the hood.
    const hair: HeadProfileRow[] = [];
    for (const [rowIndex, row] of hairRows.entries()) {
      const rowCount = hairRowCounts[rowIndex]!;
      if (rowCount < Math.max(3, facePixelArea * 0.0015)) continue;
      hair.push({
        y: -MAX_TOP + (rowIndex + 0.5) * HAIR_ROW_HEIGHT,
        left: horizontalPosition(quantile(row, rowCount * 0.01)),
        right: horizontalPosition(quantile(row, rowCount * 0.99) + 1),
      });
    }
    return {
      profile: headProfile(face, hair),
      opening: clearHairline(face, (x, y) => {
        const col = Math.floor(x / scaleX);
        const row = Math.floor(y / scaleY);
        return col >= 0 && col < mask.width && row >= 0 && row < mask.height && pixels[row * mask.width + col] === HAIR;
      }),
    };
  });
}

function horizontalPosition(bucket: number): number {
  return bucket / HISTOGRAM_SIZE * 2 * MAX_SIDE - MAX_SIDE;
}

/** Fit a continuous cap to the hair and pad where the hair classifier cannot see ears. */
function headProfile(face: PhotoFace, hair: readonly HeadProfileRow[]): HeadProfileRow[] {
  const { width, height, angle } = face;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const outline = face.outline.map((point) => {
    const dx = point.x - face.x;
    const dy = point.y - face.y;
    return { x: (dx * cos + dy * sin) / width, y: (dy * cos - dx * sin) / height };
  });
  const chin = outline.reduce((lowest, point) => point.y > lowest.y ? point : lowest, { x: 0, y: 0 });
  const lowerJaw = outlineSpan(outline, 0.45);
  const top = Math.min(CROWN_TOP, (hair[0]?.y ?? CROWN_TOP) - (hair.length ? HAIR_ROW_HEIGHT * 0.85 : 0));
  const rows = Math.ceil((CHIN_BOTTOM - top) / (HAIR_ROW_HEIGHT * 0.75));
  return Array.from({ length: rows + 1 }, (_, index) => {
    const y = top + (CHIN_BOTTOM - top) * index / rows;
    const sampleY = Math.max(-0.48, Math.min(0.48, y));
    const headSpan = outlineSpan(outline, sampleY);
    const earSpan = 0.18 * Math.sqrt(Math.max(0, 1 - ((y + 0.08) / 0.37) ** 2));
    const crownProgress = (y - CROWN_TOP) / (TEMPLE_HEIGHT - CROWN_TOP);
    const crownSpan = 0.53 * Math.sqrt(Math.max(0, 1 - (1 - crownProgress) ** 2));
    const margin = 0.045;
    let left = Math.min(-crownSpan, headSpan.left - earSpan);
    let right = Math.max(crownSpan, headSpan.right + earSpan);
    if (y > 0.45) {
      const progress = (y - 0.45) / (CHIN_BOTTOM - 0.45);
      const taper = Math.sqrt(Math.max(0, 1 - progress ** 2));
      left = chin.x + (lowerJaw.left - chin.x) * taper;
      right = chin.x + (lowerJaw.right - chin.x) * taper;
    }
    for (const band of hair) {
      if (Math.abs(y - band.y) > HAIR_ROW_HEIGHT * 1.05) continue;
      left = Math.min(left, band.left);
      right = Math.max(right, band.right);
    }
    return { y: y * height, left: (left - margin) * width, right: (right + margin) * width };
  });
}

function outlineSpan(outline: readonly PhotoPoint[], y: number): { left: number; right: number } {
  let left = 0;
  let right = 0;
  for (const [index, a] of outline.entries()) {
    const b = outline[(index + 1) % outline.length]!;
    if ((a.y > y) === (b.y > y)) continue;
    const x = a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y);
    left = Math.min(left, x);
    right = Math.max(right, x);
  }
  return { left, right };
}

function clearHairline(face: PhotoFace, isHair: (x: number, y: number) => boolean): PhotoPoint[] {
  const sin = Math.sin(face.angle);
  const cos = Math.cos(face.angle);
  const outline = face.outline.flatMap((point, i) => {
    const next = face.outline[(i + 1) % face.outline.length]!;
    return [point, { x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 }];
  });
  return outline.map((point) => {
    const dx = point.x - face.x;
    const dy = point.y - face.y;
    const localY = dy * cos - dx * sin;
    // Only tuck in the forehead and upper temples. Keep the eye and jaw geometry intact.
    if (localY > -face.height * 0.22) return point;
    let { x, y } = point;
    for (let step = 0; step < 5 && isHair(x, y); step++) {
      x -= dx * 0.032;
      y -= dy * 0.032;
    }
    return { x, y };
  });
}

function quantile(histogram: Uint32Array, target: number): number {
  let count = 0;
  for (let bin = 0; bin < histogram.length; bin++) {
    count += histogram[bin]!;
    if (count >= target) return bin;
  }
  return histogram.length - 1;
}
