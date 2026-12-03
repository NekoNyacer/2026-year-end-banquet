import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, afterNextRender, computed, effect, signal, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonContent, IonRouterLinkWithHref } from '@ionic/angular';
import { environment } from '../../../environments/environment';
import { rasterizeFrame } from '../../core/frame-image';
import {
  SHARE_NOTICE,
  clampTransform,
  coverTransform,
  limitLongSide,
  swipeStep,
  wrapIndex,
  zoomAt,
  type PhotoTransform,
  type Size,
} from '../../core/photo';

interface FrameDef {
  id: string;
  name: string;
  src: string;
  output: { w: number; h: number };
}

type Stage = 'camera' | 'edit';
type Source = ImageBitmap | HTMLCanvasElement;

const MAX_SOURCE_LONG = 2400;
const JPEG_QUALITY = 0.9;

/**
 * 吉祥物相框拍照（規格 §5.7、§5.8）：純前端 canvas 合成，全程不上傳。
 * 相機預覽可鏡像，輸出不鏡像；相機不可用時改用選擇相片。
 * 相框（PNG 或 SVG）可左右滑動切換：相機畫面直接滑預覽；編輯畫面一指拖曳是移動相片，改滑相框列。
 */
@Component({
  selector: 'app-photo-page',
  imports: [IonContent, RouterLink, IonRouterLinkWithHref, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- 相框切換列：左右滑動、或點兩側箭頭；只有一個相框時不顯示 -->
    <ng-template #switcher>
      @if (frames().length > 1) {
        <div
          class="flex touch-pan-y items-center justify-between gap-2 select-none"
          (pointerdown)="swipeStart($event)"
          (pointerup)="swipeEnd($event)"
          (pointercancel)="swipeCancel()"
        >
          <button type="button" class="btn btn-circle btn-ghost text-3xl" [class.text-white]="stage() === 'camera'" aria-label="上一個相框" (click)="stepFrame(-1)">‹</button>
          <div class="flex min-w-0 flex-col items-center gap-1 text-center" aria-live="polite">
            <span class="truncate text-sm font-bold">{{ frame()?.name }}</span>
            <span class="flex gap-1.5" aria-hidden="true">
              @for (f of frames(); track f.id; let i = $index) {
                <span class="size-2 rounded-full bg-current" [class.opacity-30]="i !== frameIndex()"></span>
              }
            </span>
            <span class="text-xs opacity-70">左右滑動換相框（{{ frameIndex() + 1 }}／{{ frames().length }}）</span>
          </div>
          <button type="button" class="btn btn-circle btn-ghost text-3xl" [class.text-white]="stage() === 'camera'" aria-label="下一個相框" (click)="stepFrame(1)">›</button>
        </div>
      }
    </ng-template>

    <ion-content [scrollY]="stage() === 'edit'" [class.dark]="stage() === 'camera'">
      <input #file type="file" accept="image/*" class="hidden" (change)="onFile($event)" />

      @if (stage() === 'camera') {
        <div class="flex min-h-full flex-col bg-[#1c1716] text-white">
          <header class="flex items-center justify-between px-4 pt-[calc(env(safe-area-inset-top,0px)+12px)] pb-3">
            <a routerLink="/map" routerDirection="back" class="btn btn-ghost btn-sm px-1 text-base text-white">‹ 返回</a>
            <span class="font-bold">設施 4・吉祥物拍照</span>
          </header>

          <div class="relative mx-auto w-full max-w-[520px] flex-1 px-3">
            <div
              class="relative mx-auto aspect-[3/4] max-h-[68vh] touch-pan-y overflow-hidden rounded-box bg-[#3c4a6b] select-none"
              (pointerdown)="swipeStart($event)"
              (pointerup)="swipeEnd($event)"
              (pointercancel)="swipeCancel()"
            >
              <video #video class="absolute inset-0 h-full w-full object-cover" [class.-scale-x-100]="facing() === 'user'" playsinline muted autoplay></video>
              <!-- 以相框 id 追蹤：換相框時舊圖移除、新圖重建，滑入動畫才會重播 -->
              @for (f of shown(); track f.id) {
                <img [src]="f.src" alt="" class="frame-in pointer-events-none absolute inset-0 h-full w-full" [style.--from]="slideFrom() + 'px'" />
              }
              @if (camError()) {
                <div class="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/55 p-6 text-center">
                  <p class="text-lg font-bold">{{ camError() }}</p>
                  <p class="text-sm opacity-80">可改用手機預設瀏覽器（Safari／Chrome）開啟，或從相簿選擇照片。</p>
                  <button type="button" class="btn btn-primary" (click)="file.click()">從相簿選擇</button>
                </div>
              } @else if (!camReady()) {
                <p class="absolute top-4 right-4 left-4 rounded-full bg-black/55 px-4 py-2 text-center text-sm">允許相機權限即可拍照；無法開啟請點「相簿」</p>
              }
            </div>
          </div>

          <div class="mx-auto w-full max-w-[520px] px-6 pt-2">
            <ng-container [ngTemplateOutlet]="switcher" />
          </div>

          <div class="grid grid-cols-3 items-center px-6 pt-3 pb-[calc(env(safe-area-inset-bottom,0px)+24px)]">
            <button type="button" class="flex flex-col items-center gap-1.5 justify-self-start text-sm" (click)="file.click()">
              <span class="grid size-12 place-items-center rounded-xl border-2 border-white/80">
                <svg viewBox="0 0 24 24" class="size-6 fill-none stroke-current stroke-2" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="m4 18 5-5 4 4 3-3 4 4" stroke-linejoin="round" /></svg>
              </span>
              相簿
            </button>
            <button type="button" class="size-20 justify-self-center rounded-full border-[5px] border-accent bg-white disabled:opacity-40" [disabled]="!camReady()" (click)="capture()" aria-label="拍照"></button>
            <button type="button" class="flex flex-col items-center gap-1.5 justify-self-end text-sm disabled:opacity-40" [disabled]="!camReady() && !camError()" (click)="switchCamera()">
              <span class="grid size-12 place-items-center rounded-xl border-2 border-white/80">
                <svg viewBox="0 0 24 24" class="size-6 fill-none stroke-current stroke-2" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.5-4.5M4 13a8 8 0 0 0 14.5 4.5M5 3v4h4M19 21v-4h-4" stroke-linecap="round" stroke-linejoin="round" /></svg>
              </span>
              切換鏡頭
            </button>
          </div>
        </div>
      } @else {
        <main class="mx-auto flex max-w-[520px] flex-col gap-3 px-5 pt-[calc(env(safe-area-inset-top,0px)+12px)] pb-8">
          <button type="button" class="btn btn-ghost btn-sm self-start px-1 text-base" (click)="retake()">‹ 重拍</button>
          <h1 class="text-center text-3xl font-black">拍好了！</h1>
          <p class="text-center text-muted">拖曳、雙指縮放調整位置，確認後儲存到手機相簿</p>

          <div class="relative mx-auto aspect-[3/4] w-full overflow-hidden rounded-box bg-[#3c4a6b] touch-none select-none">
            <canvas
              #editor
              class="h-full w-full"
              (pointerdown)="onPointerDown($event)"
              (pointermove)="onPointerMove($event)"
              (pointerup)="onPointerUp($event)"
              (pointercancel)="onPointerUp($event)"
              (wheel)="onWheel($event)"
              aria-label="照片編輯區，可拖曳與縮放"
            ></canvas>
          </div>

          <ng-container [ngTemplateOutlet]="switcher" />

          <button type="button" class="btn btn-primary btn-lg w-full text-lg" [disabled]="saving()" (click)="save()">
            @if (saving()) {
              <span class="loading loading-spinner"></span>
            }
            儲存到手機
          </button>
          <button type="button" class="btn btn-outline btn-neutral btn-lg w-full bg-base-100 text-lg" (click)="retake()">重拍</button>
          @if (shareEnabled) {
            <button type="button" class="btn btn-lg w-full border-0 bg-base-300 text-lg" [disabled]="!saved()" (click)="shareNotice.set(true)">分享給主辦方</button>
          } @else {
            <button type="button" class="btn btn-lg w-full text-base" disabled>分享給主辦方（收件方式確認後開放）</button>
          }
          <p class="fine-print">照片只在你的手機上合成，不會自動上傳。</p>

          @if (resultUrl()) {
            <div class="card card-border card-line bg-base-100">
              <div class="card-body items-center gap-2 p-4 text-center">
                <p class="font-bold">如果沒有跳出儲存，請長按下方圖片選「儲存影像」</p>
                <img [src]="resultUrl()" alt="合成後的照片" class="w-full rounded-lg" />
              </div>
            </div>
          }
        </main>
      }
    </ion-content>

    @if (shareNotice()) {
      <div class="modal modal-open" role="dialog" aria-modal="true" aria-labelledby="share-title">
        <div class="modal-box">
          <h2 id="share-title" class="text-xl font-black">分享給主辦方之前</h2>
          <ul class="mt-3 list-disc space-y-1 pl-5">
            @for (line of notice; track line) {
              <li>{{ line }}</li>
            }
          </ul>
          <p class="mt-3 text-sm text-muted">將以新分頁開啟主辦方的收件頁面，本網站不接收、不儲存照片。</p>
          <div class="modal-action">
            <button type="button" class="btn btn-ghost" (click)="shareNotice.set(false)">取消</button>
            <button type="button" class="btn btn-primary" (click)="openShare()">我了解，前往分享</button>
          </div>
        </div>
      </div>
    }
  `,
  styles: `
    ion-content.dark {
      --background: #1c1716;
    }
    .frame-in {
      animation: frame-in 220ms ease-out;
    }
    @keyframes frame-in {
      from {
        opacity: 0;
        transform: translateX(var(--from, 0));
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .frame-in {
        animation: none;
      }
    }
  `,
})
export class PhotoPage implements OnDestroy {
  protected readonly stage = signal<Stage>('camera');
  protected readonly frames = signal<FrameDef[]>([]);
  protected readonly frameIndex = signal(0);
  protected readonly frame = computed(() => this.frames()[this.frameIndex()] ?? null);
  /** 只有目前這一個（供 @for 以 id 追蹤，換相框時重播滑入動畫） */
  protected readonly shown = computed(() => {
    const f = this.frame();
    return f ? [f] : [];
  });
  /** 新相框從哪一側滑入（單位 px）：往左滑→下一個→從右邊進來 */
  private readonly slideDir = signal<-1 | 1>(1);
  protected readonly slideFrom = computed(() => this.slideDir() * 40);
  protected readonly facing = signal<'user' | 'environment'>('user');
  protected readonly camReady = signal(false);
  protected readonly camError = signal('');
  protected readonly saving = signal(false);
  protected readonly saved = signal(false);
  protected readonly resultUrl = signal<string | null>(null);
  protected readonly shareNotice = signal(false);
  protected readonly shareEnabled = environment.features.photoShare && !!environment.photoShareUrl;
  protected readonly notice = SHARE_NOTICE;

  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');
  private readonly editor = viewChild<ElementRef<HTMLCanvasElement>>('editor');
  private stream: MediaStream | null = null;
  private source: Source | null = null;
  /** 已轉成輸出尺寸的相框圖層（id → canvas）；載入完成才會出現 */
  private readonly layers = signal<ReadonlyMap<string, HTMLCanvasElement>>(new Map());
  private readonly frameLayer = computed(() => {
    const f = this.frame();
    return (f && this.layers().get(f.id)) ?? null;
  });
  private swipeFrom: { id: number; x: number; y: number } | null = null;
  private readonly transform = signal<PhotoTransform>({ scale: 1, x: 0, y: 0 });
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;

  private readonly outSize = computed<Size>(() => {
    const f = this.frame();
    return f ? { w: f.output.w, h: f.output.h } : { w: 1080, h: 1440 };
  });

  constructor() {
    void this.loadFrames();
    afterNextRender(() => void this.startCamera());
    // 編輯畫面：相片位置或相框改變就重畫
    effect(() => {
      this.transform();
      this.frameLayer();
      const c = this.editor();
      if (c) untracked(() => this.drawPreview(c.nativeElement));
    });
  }

  ngOnDestroy(): void {
    this.stopCamera();
    this.revokeResult();
  }

  /* ───────────── 相框 ───────────── */

  private async loadFrames(): Promise<void> {
    try {
      const res = await fetch('assets/frames/frames.json', { cache: 'no-cache' });
      const cfg = (await res.json()) as { frames: FrameDef[] };
      const first = cfg.frames[0];
      if (!first) return;
      // 預覽與編輯區的比例是固定的，只收和第一個相框同輸出尺寸的
      const list = cfg.frames.filter((f) => f.output.w === first.output.w && f.output.h === first.output.h);
      this.frames.set(list);
      await Promise.all(list.map((f) => this.loadLayer(f)));
    } catch {
      /* 沒有相框也能拍照 */
    }
  }

  private async loadLayer(f: FrameDef): Promise<void> {
    try {
      const layer = await rasterizeFrame(f.src, f.output);
      this.layers.update((m) => new Map(m).set(f.id, layer));
    } catch {
      // 載不到的相框直接拿掉，免得使用者以為套上了、輸出卻沒有
      const keep = this.frame()?.id;
      const rest = this.frames().filter((x) => x.id !== f.id);
      this.frames.set(rest);
      this.frameIndex.set(Math.max(0, rest.findIndex((x) => x.id === keep)));
    }
  }

  /** 切換相框（+1 下一個、-1 上一個，循環） */
  protected stepFrame(step: -1 | 1): void {
    const n = this.frames().length;
    if (n < 2) return;
    this.slideDir.set(step);
    this.frameIndex.update((i) => wrapIndex(i + step, n));
    if (this.stage() === 'edit') {
      // 已儲存的圖是舊相框的，要重新儲存
      this.saved.set(false);
      this.revokeResult();
    }
  }

  protected swipeStart(ev: PointerEvent): void {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    this.swipeFrom = { id: ev.pointerId, x: ev.clientX, y: ev.clientY };
  }

  protected swipeEnd(ev: PointerEvent): void {
    const from = this.swipeFrom;
    this.swipeFrom = null;
    if (!from || from.id !== ev.pointerId) return;
    const step = swipeStep(ev.clientX - from.x, ev.clientY - from.y);
    if (step) this.stepFrame(step);
  }

  protected swipeCancel(): void {
    this.swipeFrom = null;
  }

  /* ───────────── 相機 ───────────── */

  private async startCamera(): Promise<void> {
    this.stopCamera();
    this.camReady.set(false);
    this.camError.set('');
    if (!navigator.mediaDevices?.getUserMedia) {
      this.camError.set('這個瀏覽器無法使用相機');
      return;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: this.facing(), width: { ideal: 1920 }, height: { ideal: 1440 } },
        audio: false,
      });
      const v = this.video()?.nativeElement;
      if (!v) return;
      v.srcObject = this.stream;
      await v.play();
      this.camReady.set(true);
    } catch (e) {
      const name = (e as DOMException).name;
      this.camError.set(
        name === 'NotAllowedError' ? '沒有取得相機權限' : name === 'NotFoundError' ? '找不到可用的相機' : '目前無法開啟相機',
      );
    }
  }

  private stopCamera(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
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
    this.useSource(c);
  }

  protected async onFile(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    try {
      let bmp: Source = await createImageBitmap(f, { imageOrientation: 'from-image' });
      const size = limitLongSide({ w: bmp.width, h: bmp.height }, MAX_SOURCE_LONG);
      if (size.w !== bmp.width) {
        const c = document.createElement('canvas');
        c.width = size.w;
        c.height = size.h;
        c.getContext('2d')!.drawImage(bmp, 0, 0, size.w, size.h);
        bmp.close();
        bmp = c;
      }
      this.useSource(bmp);
    } catch {
      this.camError.set('無法讀取這張相片，請換一張試試');
    }
  }

  private useSource(src: Source): void {
    if (this.source instanceof ImageBitmap) this.source.close();
    this.source = src;
    this.stopCamera();
    this.saved.set(false);
    this.revokeResult();
    this.transform.set(coverTransform({ w: src.width, h: src.height }, this.outSize()));
    this.stage.set('edit');
  }

  protected retake(): void {
    this.stage.set('camera');
    this.revokeResult();
    setTimeout(() => void this.startCamera());
  }

  /* ───────────── 編輯（拖曳、雙指縮放） ───────────── */

  /** 螢幕座標 → 輸出畫布座標的比例 */
  private canvasScale(): number {
    const c = this.editor()?.nativeElement;
    return c ? this.outSize().w / c.getBoundingClientRect().width : 1;
  }

  private apply(t: PhotoTransform): void {
    if (!this.source) return;
    this.transform.set(clampTransform(t, { w: this.source.width, h: this.source.height }, this.outSize()));
  }

  protected onPointerDown(ev: PointerEvent): void {
    (ev.target as HTMLElement).setPointerCapture(ev.pointerId);
    this.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (this.pointers.size === 2) this.pinchDist = this.distance();
  }

  protected onPointerMove(ev: PointerEvent): void {
    const prev = this.pointers.get(ev.pointerId);
    if (!prev) return;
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
    if (this.source) ctx.drawImage(this.source, t.x * k, t.y * k, this.source.width * t.scale * k, this.source.height * t.scale * k);
    const layer = this.frameLayer();
    if (layer) ctx.drawImage(layer, 0, 0, w, h);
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
    if (!this.source) return;
    this.saving.set(true);
    try {
      const out = this.outSize();
      const c = document.createElement('canvas');
      c.width = out.w;
      c.height = out.h;
      this.compose(c.getContext('2d')!, out.w, out.h);
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', JPEG_QUALITY));
      if (!blob) throw new Error('toBlob failed');
      const name = `dream-carnival-${Date.now()}.jpg`;
      const file = new File([blob], name, { type: 'image/jpeg' });
      this.revokeResult();
      this.resultUrl.set(URL.createObjectURL(blob));

      if (navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: '夢想嘉年華' });
          this.saved.set(true);
          return;
        } catch (e) {
          if ((e as DOMException).name === 'AbortError') return;
        }
      }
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

  private revokeResult(): void {
    const u = this.resultUrl();
    if (u) URL.revokeObjectURL(u);
    this.resultUrl.set(null);
  }
}
