import type { FaceLandmarker, NormalizedLandmark } from '@mediapipe/tasks-vision';
import { limitLongSide, type Size } from './photo';
import { PhotoHeadCoverage, type HeadCoverage } from './photo-head-coverage';

export interface PhotoPoint {
  x: number;
  y: number;
}

export interface PhotoFace extends PhotoPoint {
  width: number;
  height: number;
  angle: number;
  /** 眼線高度與鼻尖偏移量，使用以臉為原點、校正傾斜後的座標。 */
  eyeY: number;
  turn: number;
  outline: readonly PhotoPoint[];
  head?: HeadCoverage;
}

/** 即時預覽多久重算一次頭髮範圍（毫秒）；有新的臉出現時可以提早 */
const HAIR_REFRESH = 4000;
const HAIR_REFRESH_NEW_FACE = 1000;

const FACE_MODEL_SRC = 'assets/frames/face-landmarker.task';

/** 偵測結果以未鏡像、未裁切的原始照片座標表示。 */
export class PhotoFaceDetector {
  private readonly input = document.createElement('canvas');
  private recent: PhotoFace[] = [];
  private hairAt = -Infinity;

  private constructor(
    private readonly detector: FaceLandmarker,
    private readonly outlineIndices: readonly number[],
    private readonly headCoverage?: PhotoHeadCoverage,
  ) {}

  static async create(): Promise<PhotoFaceDetector> {
    const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
    const runtime = await FilesetResolver.forVisionTasks(new URL('assets/face-detection', document.baseURI).href);
    const detector = await FaceLandmarker.createFromOptions(runtime, {
      baseOptions: { modelAssetPath: new URL(FACE_MODEL_SRC, document.baseURI).href },
      runningMode: 'IMAGE',
      numFaces: 8,
      minFaceDetectionConfidence: 0.55,
    });
    const headCoverage = await PhotoHeadCoverage.create(runtime).catch(() => undefined);
    return new PhotoFaceDetector(detector, FaceLandmarker.FACE_LANDMARKS_FACE_OVAL.map(({ start }) => start), headCoverage);
  }

  /** quick：即時預覽用。每次只找臉，頭髮範圍隔幾秒才重算，其餘時間沿用上次的頭套大小 */
  detect(source: CanvasImageSource, original: Size, quick = false): PhotoFace[] {
    const size = limitLongSide(original, 640);
    if (this.input.width !== size.w || this.input.height !== size.h) {
      this.input.width = size.w;
      this.input.height = size.h;
    }
    const ctx = this.input.getContext('2d')!;
    ctx.clearRect(0, 0, size.w, size.h);
    ctx.drawImage(source, 0, 0, size.w, size.h);

    const { faceLandmarks } = this.detector.detect(this.input);
    const faces = faceLandmarks.map((landmarks) => this.measureFace(landmarks, original));
    if (!faces.length || !this.headCoverage) return faces;
    if (quick) {
      const age = performance.now() - this.hairAt;
      if (age < (faces.length > this.recent.length ? HAIR_REFRESH_NEW_FACE : HAIR_REFRESH)) {
        return faces.map((face) => reuseHead(face, this.recent));
      }
    }

    const coverage = this.headCoverage.detect(this.input, original, faces);
    const covered = faces.map((face, index) => ({ ...face, head: coverage[index] }));
    if (quick) {
      this.recent = covered;
      this.hairAt = performance.now();
    }
    return covered;
  }

  private measureFace(landmarks: NormalizedLandmark[], original: Size): PhotoFace {
    const point = (index: number): PhotoPoint => ({ x: landmarks[index].x * original.w, y: landmarks[index].y * original.h });
    const outline = this.outlineIndices.map(point);
    // Use the eye corners so gaze direction does not affect head roll.
    const [leftOuter, leftInner, rightInner, rightOuter] = [33, 133, 362, 263].map(point);
    const angle = Math.atan2(
      rightOuter.y + rightInner.y - leftOuter.y - leftInner.y,
      rightOuter.x + rightInner.x - leftOuter.x - leftInner.x,
    );
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const aligned = outline.map(({ x, y }) => ({ x: x * cos + y * sin, y: y * cos - x * sin }));
    const horizontal = aligned.map(({ x }) => x);
    const vertical = aligned.map(({ y }) => y);
    const left = Math.min(...horizontal);
    const right = Math.max(...horizontal);
    const top = Math.min(...vertical);
    const bottom = Math.max(...vertical);
    const x = (left + right) / 2;
    const y = (top + bottom) / 2;
    const eye = {
      x: (leftOuter.x + leftInner.x + rightInner.x + rightOuter.x) / 4,
      y: (leftOuter.y + leftInner.y + rightInner.y + rightOuter.y) / 4,
    };
    const nose = point(1);
    const width = right - left;
    const noseOffset = (nose.x - eye.x) * cos + (nose.y - eye.y) * sin;
    const turn = Math.max(-1, Math.min(1, noseOffset / (width * 0.26)));
    return {
      x: x * cos - y * sin, y: x * sin + y * cos,
      width, height: bottom - top, angle, eyeY: eye.y * cos - eye.x * sin - y, turn, outline,
    };
  }

  close(): void {
    this.headCoverage?.close();
    this.detector.close();
  }
}

/** 沿用同一個人（最近的臉）上次量到的頭髮輪廓，依臉的大小縮放；找不到就用估計值 */
export function reuseHead(face: PhotoFace, recent: readonly PhotoFace[]): PhotoFace {
  let match: PhotoFace | undefined;
  let nearest = face.width;
  for (const previous of recent) {
    const distance = Math.hypot(previous.x - face.x, previous.y - face.y);
    if (distance >= nearest) continue;
    nearest = distance;
    match = previous;
  }
  if (!match?.head) return face;
  const kx = face.width / match.width;
  const ky = face.height / match.height;
  const profile = match.head.profile.map(({ y, left, right }) => ({ y: y * ky, left: left * kx, right: right * kx }));
  return { ...face, head: { profile, opening: face.outline } };
}
