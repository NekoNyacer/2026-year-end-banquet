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

const FACE_MODEL_SRC = 'assets/frames/face-landmarker.task';

/** 偵測結果以未鏡像、未裁切的原始照片座標表示。 */
export class PhotoFaceDetector {
  private readonly input = document.createElement('canvas');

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

  detect(source: CanvasImageSource, original: Size): PhotoFace[] {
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

    const coverage = this.headCoverage.detect(this.input, original, faces);
    return faces.map((face, index) => ({ ...face, head: coverage[index] }));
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

