import { NgTemplateOutlet } from '@angular/common';
import { Component, ElementRef, OnDestroy, afterNextRender, computed, effect, signal, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonContent, IonRouterLinkWithHref } from '@ionic/angular';
import { environment } from '../../../environments/environment';
import { loadContent, type KaniDoc } from '../../core/content';
import { loadPhotoImage } from '../../core/frame-image';
import { KANI_START, clampKani, dragKani, hitsKani, kaniRect, type KaniPose } from '../../core/kani-pose';
import { PhotoFaceDetector, type PhotoFace } from '../../core/photo-faces';
import { SheepHoodRenderer } from '../../core/sheep-hood';
import {
  SHARE_NOTICE,
  clampTransform,
  coverTransform,
  limitLongSide,
  outputSizeFor,
  zoomAt,
  type PhotoTransform,
  type Size,
} from '../../core/photo';
import { KaniStrip, type KaniKind } from '../../shared/kani-strip';
import type { KaniViewer } from '../profile/kani-viewer';

type Stage = 'camera' | 'edit';
type Source = ImageBitmap | HTMLCanvasElement;

const MAX_SOURCE_LONG = 2400;
const JPEG_QUALITY = 0.9;
const LIVE_HOOD_LONG_SIDE = 900;
/** 預覽時每次偵測至少間隔這麼久；手機較慢時再拉長，偵測最多佔三分之一的時間 */
const LIVE_HOOD_INTERVAL = 250;
/** 相簿照片的輸出尺寸；相機拍的照片改用預覽畫面的比例，拍到的就是看到的 */
const ALBUM_OUT_SIZE: Size = { w: 1080, h: 1440 };
const HOOD_SRC = 'assets/frames/sheep-hood-3d.png';

/**
 * 吉祥物相框拍照（規格 §5.7、§5.8）：純前端 canvas 合成，全程不上傳。
 * 相機預覽可鏡像，輸出不鏡像；相機不可用時改用選擇相片。
 * 3D 卡尼疊在相機畫面上（iPhone 的 Safari 沒有 WebXR，兩種手機都用同一套做法）：位置是相對畫面，不是釘在地板上。
 */
@Component({
  selector: 'app-photo-page',
  imports: [IonContent, RouterLink, IonRouterLinkWithHref, KaniStrip, NgTemplateOutlet],
  templateUrl: './photo.page.html',
  styleUrl: './photo.page.css',
})
export class PhotoPage implements OnDestroy {
  protected readonly stage = signal<Stage>('camera');
  protected readonly facing = signal<'user' | 'environment'>('user');
  protected readonly camReady = signal(false);
  protected readonly camError = signal('');
  protected readonly saving = signal(false);
  protected readonly saved = signal(false);
  protected readonly resultUrl = signal<string | null>(null);
  protected readonly shareNotice = signal(false);
  protected readonly shareEnabled = environment.features.photoShare && !!environment.photoShareUrl;
  protected readonly notice = SHARE_NOTICE;
  protected readonly hoodEnabled = signal(true);
  protected readonly faceStatus = signal<'idle' | 'loading' | 'ready' | 'unavailable'>('idle');
  protected readonly photoFaces = signal<PhotoFace[]>([]);
  private readonly hood = signal<HTMLImageElement | null>(null);

  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');
  private readonly liveHoods = viewChild<ElementRef<HTMLCanvasElement>>('liveHoods');
  private readonly editor = viewChild<ElementRef<HTMLCanvasElement>>('editor');
  private stream: MediaStream | null = null;
  private cameraRequest = 0;
  private sourceRequest = 0;
  private editRevision = 0;
  private readonly source = signal<Source | null>(null);
  protected readonly outSize = signal<Size>(ALBUM_OUT_SIZE);
  private faceDetector?: Promise<PhotoFaceDetector>;
  private hoodImage?: Promise<HTMLImageElement>;
  private readonly hoodRenderer = new SheepHoodRenderer();
  private readonly transform = signal<PhotoTransform>({ scale: 1, x: 0, y: 0 });
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;

  // 3D 卡尼
  protected readonly kaniOn = signal(false);
  protected readonly kaniState = signal<'idle' | 'loading' | 'ready' | 'error'>('idle');
  protected readonly kaniDoc = signal<KaniDoc | null>(null);
  protected readonly kaniPick = signal<KaniKind | null>(null);
  protected readonly kaniClip = signal('idle');
  protected readonly kaniFace = signal('happy');
  protected readonly kaniMoved = signal(false);
  private kaniFaceChosen = false;
  private readonly kaniPose = signal<KaniPose>(KANI_START);
  /** 去背圖在畫面上的位置：以畫面高 100 為單位（CSS 的 cqh），x 另加畫面寬的比例 */
  protected readonly kaniBox = computed(() => {
    const p = this.kaniPose();
    const r = kaniRect({ ...p, x: 0 }, { w: 0, h: 100 });
    return { left: `calc(${p.x * 100}cqw + ${r.x}cqh)`, top: `${r.y}cqh`, width: `${r.w}cqh`, height: `${r.h}cqh` };
  });
  protected readonly kaniSprite = signal<HTMLCanvasElement | null>(null);
  private readonly kaniCanvas = viewChild<ElementRef<HTMLCanvasElement>>('kaniCanvas');
  private kaniViewer: KaniViewer | null = null;
  private kaniRequest = 0;
  private draggingKani = false;

  constructor() {
    afterNextRender(() => void this.startCamera());
    effect((onCleanup) => {
      const canvas = this.editor()?.nativeElement;
      if (!canvas) return;
      const observer = new ResizeObserver(() => this.drawPreview(canvas));
      observer.observe(canvas);
      onCleanup(() => observer.disconnect());
    });
    effect(() => {
      const canvas = this.editor()?.nativeElement;
      if (canvas) this.drawPreview(canvas);
    });
    // 卡尼是一張算好的去背圖：換動作／表情或換到編輯畫面時才重畫，移動和縮放只改 CSS
    effect(() => {
      const canvas = this.kaniCanvas()?.nativeElement;
      const sprite = this.kaniSprite();
      if (!canvas || !sprite) return;
      canvas.width = sprite.width;
      canvas.height = sprite.height;
      canvas.getContext('2d')!.drawImage(sprite, 0, 0);
    });
    effect((onCleanup) => {
      const enabled = this.hoodEnabled();
      const live = this.stage() === 'camera';
      const video = live && this.camReady() ? this.video()?.nativeElement : null;
      const canvas = live ? this.liveHoods()?.nativeElement : null;
      const photo = live ? null : this.source();
      untracked(() => this.updateHoods(onCleanup, enabled, video, canvas, photo));
    });
  }

  ngOnDestroy(): void {
    this.stopCamera();
    this.closeKani();
    this.sourceRequest++;
    this.releaseSource();
    void this.faceDetector?.then((detector) => detector.close(), () => undefined);
    this.revokeResult();
  }

  /* ───────────── 相機 ───────────── */

  private async startCamera(): Promise<void> {
    this.stopCamera();
    const request = this.cameraRequest;
    this.camError.set('');
    if (!navigator.mediaDevices?.getUserMedia) {
      this.camError.set('這個瀏覽器無法使用相機');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: this.facing(), width: { ideal: 1920 }, height: { ideal: 1440 } },
        audio: false,
      });
      const v = this.video()?.nativeElement;
      if (!v || request !== this.cameraRequest) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.stream = stream;
      v.srcObject = stream;
      await v.play();
      if (request === this.cameraRequest) this.camReady.set(true);
    } catch (e) {
      if (request !== this.cameraRequest) return;
      this.stopCamera();
      const name = (e as DOMException).name;
      this.camError.set(
        name === 'NotAllowedError' ? '沒有取得相機權限' : name === 'NotFoundError' ? '找不到可用的相機' : '目前無法開啟相機',
      );
    }
  }

  private stopCamera(): void {
    this.cameraRequest++;
    this.camReady.set(false);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    const video = this.video()?.nativeElement;
    if (video) video.srcObject = null;
  }

  protected switchCamera(): void {
    this.facing.update((f) => (f === 'user' ? 'environment' : 'user'));
    void this.startCamera();
  }

  /** 拍照：從 video 取一格（不鏡像），長邊限制後進入編輯 */
  protected capture(): void {
    const v = this.video()?.nativeElement;
    if (!v || !v.videoWidth) return;
    const size = limitLongSide({ w: v.videoWidth, h: v.videoHeight }, MAX_SOURCE_LONG);
    const c = document.createElement('canvas');
    c.width = size.w;
    c.height = size.h;
    c.getContext('2d')!.drawImage(v, 0, 0, size.w, size.h);
    this.sourceRequest++;
    const view = { w: v.clientWidth, h: v.clientHeight };
    this.useSource(c, view.w && view.h ? outputSizeFor(view) : ALBUM_OUT_SIZE);
  }

  protected async onFile(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    const request = ++this.sourceRequest;
    try {
      let bmp: Source = await createImageBitmap(f, { imageOrientation: 'from-image' });
      if (request !== this.sourceRequest) {
        bmp.close();
        return;
      }
      const size = limitLongSide({ w: bmp.width, h: bmp.height }, MAX_SOURCE_LONG);
      if (size.w !== bmp.width || size.h !== bmp.height) {
        const c = document.createElement('canvas');
        c.width = size.w;
        c.height = size.h;
        c.getContext('2d')!.drawImage(bmp, 0, 0, size.w, size.h);
        bmp.close();
        bmp = c;
      }
      this.useSource(bmp, ALBUM_OUT_SIZE);
    } catch {
      if (request === this.sourceRequest) this.camError.set('無法讀取這張相片，請換一張試試');
    }
  }

  private useSource(src: Source, out: Size): void {
    this.releaseSource();
    this.outSize.set(out);
    this.source.set(src);
    this.stopCamera();
    this.invalidateResult();
    this.photoFaces.set([]);
    this.faceStatus.set(this.hoodEnabled() ? 'loading' : 'idle');
    this.transform.set(coverTransform({ w: src.width, h: src.height }, out));
    this.pointers.clear();
    this.pinchDist = 0;
    this.kaniPick.set(null);
    this.stage.set('edit');
  }

  private releaseSource(): void {
    const previous = this.source();
    if (previous instanceof ImageBitmap) previous.close();
    this.source.set(null);
  }

  protected retake(): void {
    const request = ++this.sourceRequest;
    this.stage.set('camera');
    this.releaseSource();
    this.invalidateResult();
    this.pointers.clear();
    this.pinchDist = 0;
    this.kaniPick.set(null);
    setTimeout(() => {
      if (request === this.sourceRequest) void this.startCamera();
    });
  }

  /* ───────────── 小羊頭套 ───────────── */

  protected setHood(enabled: boolean): void {
    if (this.hoodEnabled() === enabled) return;
    this.hoodEnabled.set(enabled);
    this.faceStatus.set(enabled && this.stage() === 'edit' ? 'loading' : 'idle');
    this.invalidateResult();
  }

  private updateHoods(
    onCleanup: (cleanup: () => void) => void,
    enabled: boolean,
    video: HTMLVideoElement | null | undefined,
    canvas: HTMLCanvasElement | null | undefined,
    photo: Source | null,
  ): void {
    this.photoFaces.set([]);
    if (!enabled || (!photo && (!video || !canvas))) {
      this.faceStatus.set('idle');
      return;
    }

    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clearLive = () => canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
    onCleanup(() => {
      active = false;
      clearTimeout(timer);
      clearLive();
    });
    this.faceStatus.set('loading');
    this.faceDetector ??= PhotoFaceDetector.create().catch((error) => {
      this.faceDetector = undefined;
      throw error;
    });
    this.hoodImage ??= loadPhotoImage(HOOD_SRC).catch((error) => {
      this.hoodImage = undefined;
      throw error;
    });
    const unavailable = () => {
      if (!active) return;
      clearTimeout(timer);
      clearLive();
      this.faceStatus.set('unavailable');
    };
    void Promise.all([this.faceDetector, this.hoodImage]).then(([detector, hood]) => {
      if (!active) return;
      this.hood.set(hood);
      if (photo) {
        this.photoFaces.set(detector.detect(photo, { w: photo.width, h: photo.height }));
      } else if (video && canvas) {
        let lastVideoTime = -1;
        const drawNext = () => {
          const started = performance.now();
          try {
            if (video.readyState >= 2 && video.currentTime !== lastVideoTime && video.videoWidth) {
              lastVideoTime = video.currentTime;
              const size = { w: video.videoWidth, h: video.videoHeight };
              this.drawLiveHoods(canvas, hood, detector.detect(video, size, true), size);
            }
          } catch {
            unavailable();
            return;
          }
          // Let camera controls and scrolling respond between slow inferences.
          const elapsed = performance.now() - started;
          const idle = Math.max(LIVE_HOOD_INTERVAL - elapsed, elapsed * 2);
          timer = setTimeout(drawNext, idle);
        };
        timer = setTimeout(drawNext, 0);
      }
      this.faceStatus.set('ready');
    }).catch(unavailable);
  }

  private drawLiveHoods(canvas: HTMLCanvasElement, hood: HTMLImageElement, faces: PhotoFace[], video: Size): void {
    const view = { w: canvas.clientWidth, h: canvas.clientHeight };
    if (!view.w || !view.h) return;
    const { w, h } = limitLongSide(outputSizeFor(view), LIVE_HOOD_LONG_SIDE);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    const mirrored = this.facing() === 'user';
    if (mirrored) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    this.hoodRenderer.draw(ctx, hood, faces, coverTransform(video, { w, h }), undefined, mirrored, '3d');
    ctx.restore();
  }

  /* ───────────── 3D 卡尼 ───────────── */

  protected async toggleKani(): Promise<void> {
    if (this.kaniOn()) {
      this.closeKani();
      this.invalidateResult();
      return;
    }
    const request = ++this.kaniRequest;
    this.kaniOn.set(true);
    this.kaniState.set('loading');
    try {
      const [{ KaniViewer }, doc] = await Promise.all([import('../profile/kani-viewer'), loadContent<KaniDoc>('kani')]);
      if (request !== this.kaniRequest) return;
      const viewer = await KaniViewer.createStill();
      if (request !== this.kaniRequest) return viewer.dispose();
      this.kaniDoc.set(doc);
      this.kaniViewer = viewer;
      await this.poseKani();
      if (request === this.kaniRequest) this.kaniState.set('ready');
    } catch (e) {
      console.warn('[photo] 3D 卡尼載入失敗', e);
      if (request !== this.kaniRequest) return;
      this.closeKani();
      this.kaniState.set('error');
    }
  }

  private closeKani(): void {
    this.kaniRequest++;
    this.kaniViewer?.dispose();
    this.kaniViewer = null;
    this.kaniSprite.set(null);
    this.kaniOn.set(false);
    this.kaniPick.set(null);
    this.kaniState.set('idle');
  }

  protected openKaniPick(kind: KaniKind): void {
    this.kaniPick.update((now) => (now === kind ? null : kind));
  }

  protected chooseFace(key: string): void {
    this.kaniFaceChosen = true;
    this.kaniFace.set(key);
    void this.poseKani();
  }

  /** 換動作；攝影師還沒自己挑過表情時，順便換成適合這個動作的表情 */
  protected choosePose(key: string, expression?: string): void {
    this.kaniClip.set(key);
    if (!this.kaniFaceChosen) this.kaniFace.set(expression ?? 'happy');
    void this.poseKani();
  }

  /** 依目前的動作和表情重算一張去背圖 */
  private async poseKani(): Promise<void> {
    const viewer = this.kaniViewer;
    const sprite = await viewer?.renderStill(this.kaniClip(), this.kaniFace());
    if (!sprite || viewer !== this.kaniViewer) return;
    this.kaniSprite.set(sprite);
    this.invalidateResult();
  }

  protected resizeKani(factor: number): void {
    this.moveKani({ ...this.kaniPose(), size: this.kaniPose().size * factor });
  }

  private moveKani(pose: KaniPose): void {
    this.kaniPose.set(clampKani(pose));
    this.invalidateResult();
  }

  /** 自拍預覽是鏡像的；編輯畫面和輸出都不鏡像 */
  protected mirrored(): boolean {
    return this.stage() === 'camera' && this.facing() === 'user';
  }

  /** 這次觸控要不要給卡尼：拍照時整個畫面都可以拖，編輯時要碰到卡尼（其他地方是拖照片） */
  private grabsKani(ev: MouseEvent): boolean {
    if (!this.kaniSprite()) return false;
    if (this.stage() === 'camera') return true;
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    return hitsKani(this.kaniPose(), (ev.clientX - r.left) / r.width, (ev.clientY - r.top) / r.height, { w: r.width, h: r.height });
  }

  /* ───────────── 編輯（拖曳、雙指縮放） ───────────── */

  /** 螢幕座標 → 輸出畫布座標的比例 */
  private canvasScale(): number {
    const c = this.editor()?.nativeElement;
    return c ? this.outSize().w / c.getBoundingClientRect().width : 1;
  }

  private apply(t: PhotoTransform): void {
    const source = this.source();
    if (!source) return;
    const next = clampTransform(t, { w: source.width, h: source.height }, this.outSize());
    const current = this.transform();
    if (current.x === next.x && current.y === next.y && current.scale === next.scale) return;
    this.transform.set(next);
    this.invalidateResult();
  }

  protected onPointerDown(ev: PointerEvent): void {
    if (ev.button !== 0) return;
    if (!this.pointers.size) this.draggingKani = this.grabsKani(ev);
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (this.pointers.size === 2) this.pinchDist = this.distance();
  }

  protected onPointerMove(ev: PointerEvent): void {
    const prev = this.pointers.get(ev.pointerId);
    if (!prev) return;
    if (this.draggingKani) {
      const before = [...this.pointers.values()];
      this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
      const after = [...this.pointers.values()];
      this.moveKani(dragKani(this.kaniPose(), before, after, { w: r.width, h: r.height }, this.mirrored()));
      this.kaniMoved.set(true);
      return;
    }
    if (this.stage() !== 'edit') return;
    const k = this.canvasScale();
    if (this.pointers.size === 1) {
      const t = this.transform();
      this.apply({ ...t, x: t.x + (ev.clientX - prev.x) * k, y: t.y + (ev.clientY - prev.y) * k });
    }
    this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (this.pointers.size === 2 && this.pinchDist > 0) {
      const d = this.distance();
      const rect = this.editor()!.nativeElement.getBoundingClientRect();
      const pts = [...this.pointers.values()];
      const cx = ((pts[0]!.x + pts[1]!.x) / 2 - rect.left) * k;
      const cy = ((pts[0]!.y + pts[1]!.y) / 2 - rect.top) * k;
      this.apply(zoomAt(this.transform(), d / this.pinchDist, cx, cy));
      this.pinchDist = d;
    }
  }

  protected onPointerUp(ev: PointerEvent): void {
    this.pointers.delete(ev.pointerId);
    this.pinchDist = this.pointers.size === 2 ? this.distance() : 0;
  }

  protected onWheel(ev: WheelEvent): void {
    ev.preventDefault();
    if (this.grabsKani(ev)) return this.resizeKani(ev.deltaY < 0 ? 1.08 : 1 / 1.08);
    if (this.stage() !== 'edit') return;
    const rect = this.editor()!.nativeElement.getBoundingClientRect();
    const k = this.canvasScale();
    this.apply(zoomAt(this.transform(), ev.deltaY < 0 ? 1.08 : 1 / 1.08, (ev.clientX - rect.left) * k, (ev.clientY - rect.top) * k));
  }

  private distance(): number {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  /* ───────────── 繪製與輸出 ───────────── */

  private compose(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const out = this.outSize();
    const k = w / out.w;
    const t = this.transform();
    ctx.fillStyle = '#3c4a6b';
    ctx.fillRect(0, 0, w, h);
    const source = this.source();
    if (source) ctx.drawImage(source, t.x * k, t.y * k, source.width * t.scale * k, source.height * t.scale * k);
    const hood = this.hood();
    if (hood && this.hoodEnabled()) {
      this.hoodRenderer.draw(ctx, hood, this.photoFaces(), { x: t.x * k, y: t.y * k, scale: t.scale * k }, undefined, false, '3d');
    }
  }

  private drawPreview(c: HTMLCanvasElement): void {
    const rect = c.getBoundingClientRect();
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    const ctx = c.getContext('2d');
    if (ctx) this.compose(ctx, w, h);
  }

  protected async save(): Promise<void> {
    if (!this.source() || this.saving() || this.faceStatus() === 'loading') return;
    const revision = this.editRevision;
    this.saving.set(true);
    try {
      const out = this.outSize();
      const c = document.createElement('canvas');
      c.width = out.w;
      c.height = out.h;
      const ctx = c.getContext('2d')!;
      this.compose(ctx, out.w, out.h);
      const kani = this.kaniSprite();
      if (kani) {
        const r = kaniRect(this.kaniPose(), out);
        ctx.drawImage(kani, r.x, r.y, r.w, r.h);
      }
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', JPEG_QUALITY));
      if (!blob) throw new Error('toBlob failed');
      if (revision !== this.editRevision) return;
      const name = `dream-carnival-${Date.now()}.jpg`;
      const file = new File([blob], name, { type: 'image/jpeg' });
      this.revokeResult();
      this.resultUrl.set(URL.createObjectURL(blob));

      if (navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: '夢想嘉年華' });
          if (revision === this.editRevision) this.saved.set(true);
          return;
        } catch (e) {
          if ((e as DOMException).name === 'AbortError') return;
        }
      }
      if (revision !== this.editRevision) return;
      const a = document.createElement('a');
      a.href = this.resultUrl()!;
      a.download = name;
      a.click();
      this.saved.set(true);
    } finally {
      this.saving.set(false);
    }
  }

  protected openShare(): void {
    this.shareNotice.set(false);
    globalThis.open(environment.photoShareUrl, '_blank', 'noopener');
  }

  private invalidateResult(): void {
    this.editRevision++;
    this.saved.set(false);
    this.revokeResult();
  }

  private revokeResult(): void {
    const u = this.resultUrl();
    if (u) URL.revokeObjectURL(u);
    this.resultUrl.set(null);
  }
}
