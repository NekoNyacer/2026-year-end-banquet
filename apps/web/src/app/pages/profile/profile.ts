import { ChangeDetectionStrategy, Component, ElementRef, Injector, OnDestroy, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { Location } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { IonContent, IonHeader, type ViewWillLeave } from '@ionic/angular';
import { loadContent, type KaniDoc } from '../../core/content';
import { KaniStrip, type KaniKind } from '../../shared/kani-strip';
import { PageHeader } from '../../shared/page-header';
import type { KaniViewer } from './kani-viewer';

interface Swatch {
  zh: string;
  en: string;
  hex: string;
}

interface Zoom {
  src: string;
  alt: string;
  w: number;
  h: number;
}

type TabKey = 'about' | 'style';
type Mode = '3d' | 'still';

const TABS: { key: TabKey; label: string }[] = [
  { key: 'about', label: '認識卡尼' },
  { key: 'style', label: '造型細節' },
];

/** 造型標記的標籤放在圖的哪一側、多高（％），照線框稿 */
const PINS: Record<string, { side: 'left' | 'right'; top: number }> = {
  wool: { side: 'left', top: 8 },
  ear: { side: 'right', top: 8 },
  medallion: { side: 'left', top: 62 },
  cuff: { side: 'right', top: 68 },
};

/** 標記點在正面算圖（turnaround_front.webp）上的位置（％） */
const SPOTS: Record<string, [number, number]> = {
  medallion: [50, 54],
  ear: [80, 22],
  wool: [40, 15],
  cuff: [84, 54],
};

/**
 * 角色介紹（卡尼）：分成兩個分頁——認識卡尼／造型細節。頁首與底部導覽列和其他分頁頁面相同。
 * 「認識卡尼」固定一個畫面、不捲動：上面是 three.js 3D 模型（動態載入），下面用橫向小圖列挑表情／動作，並可切換 3D／靜態；
 * 名字以外的介紹放在畫面中央的彈窗。
 * 選「靜態」、3D 載入前或不支援 WebGL 時顯示算圖（左右滑換圖）；算圖和 3D 同一個鏡頭，切換時大小位置不變。
 * 「造型細節」是靜態正面圖加四個固定標記（圖由 scripts/kani-render-stills.mjs 產生）。
 * 文字在 assets/content/kani.json，圖片在 assets/kani/img（Blender 算圖），3D 素材在 assets/kani/3d。
 */
@Component({
  selector: 'app-profile',
  imports: [IonHeader, IonContent, KaniStrip, PageHeader],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './profile.html',
  styleUrl: './profile.css',
})
export class Profile implements OnDestroy, ViewWillLeave {
  private readonly location = inject(Location);
  private readonly injector = inject(Injector);
  protected readonly img = 'assets/kani/img/';
  protected readonly tabs = TABS;
  protected readonly pins = PINS;
  protected readonly doc = signal<KaniDoc | null>(null);
  protected readonly error = signal(false);
  protected readonly palette = signal<Swatch[]>([]);
  protected readonly paletteOpen = signal(false);

  // 分頁（網址 ?tab=style 可直接打開造型細節）
  protected readonly tab = signal<TabKey>('about');

  // 表情與動作
  /** 目前的動作；'idle'＝站好 */
  protected readonly clip = signal('idle');
  protected readonly expression = signal('wink');
  /** 小圖列正在挑表情還是動作 */
  protected readonly pickKind = signal<KaniKind>('expr');
  /** 和 3D 同一個鏡頭的全身算圖 */
  protected readonly stillSrc = computed(
    () => this.img + (this.clip() === 'idle' ? `still_expr_${this.expression()}` : `still_pose_${this.clip()}`) + '.webp',
  );
  protected readonly label = computed(() => {
    const d = this.doc();
    return (d?.poses.find((p) => p.key === this.clip()) ?? d?.expressions.find((e) => e.key === this.expression()))?.label ?? '';
  });
  private swipeX: number | null = null;

  private readonly content = viewChild(IonContent);
  private readonly introDialog = viewChild<ElementRef<HTMLDialogElement>>('introDialog');

  // 3D（認識卡尼分頁）
  private readonly stage = viewChild<ElementRef<HTMLElement>>('stage');
  private viewer: KaniViewer | null = null;
  private opening = 0;
  protected readonly viewerState = signal<'idle' | 'loading' | 'ready' | 'error'>('idle');
  private readonly mode = signal<Mode>('3d');
  /** 切換鈕標示的模式：3D 載入失敗時只能看靜態 */
  protected readonly shownMode = computed<Mode>(() => (this.viewerState() === 'error' ? 'still' : this.mode()));
  /** 畫面上看到的是 3D 模型（否則是算圖） */
  protected readonly is3d = computed(() => this.mode() === '3d' && this.viewerState() === 'ready');

  // 造型細節
  protected readonly mark = signal('medallion');
  protected readonly detail = computed(() => this.doc()?.details.find((d) => d.key === this.mark()));
  private readonly detailStage = viewChild<ElementRef<HTMLElement>>('detailStage');
  private readonly front = viewChild<ElementRef<HTMLImageElement>>('front');
  private readonly onResize = () => this.drawSpots();

  // 點圖放大
  private readonly zoomDialog = viewChild<ElementRef<HTMLDialogElement>>('zoomDialog');
  protected readonly zoom = signal<Zoom | null>(null);

  constructor() {
    const q = inject(ActivatedRoute).snapshot.queryParamMap.get('tab');
    if (TABS.some((t) => t.key === q)) this.tab.set(q as TabKey);
    loadContent<KaniDoc>('kani')
      .then((d) => {
        if (!d.expressions.some((e) => e.key === this.expression())) this.expression.set(d.expressions[0]?.key ?? '');
        this.mark.set(d.details[0]?.key ?? '');
        this.doc.set(d);
        // 等舞台元素畫出來再載入 3D
        if (this.tab() === 'about') afterNextRender(() => void this.openViewer(), { injector: this.injector });
      })
      .catch(() => this.error.set(true));
    fetch(`${this.img}palette.json`, { cache: 'no-cache' })
      .then((r) => (r.ok ? (r.json() as Promise<Swatch[]>) : []))
      .then((p) => this.palette.set(p))
      .catch(() => undefined);
  }

  // ---- 分頁 ----
  protected selectTab(key: TabKey, focus = false): void {
    // 換分頁從頂端看起，免得沿用另一頁捲到一半的位置
    if (key !== this.tab()) void this.content()?.scrollToTop(0);
    this.tab.set(key);
    this.location.replaceState('/profile', key === 'about' ? '' : `tab=${key}`);
    if (focus) document.getElementById(`kani-tab-${key}`)?.focus();
    if (key === 'about' && this.mode() === '3d') void this.openViewer();
    if (key === 'style') requestAnimationFrame(() => this.drawSpots());
  }

  protected tabKey(ev: KeyboardEvent): void {
    const i = TABS.findIndex((t) => t.key === this.tab());
    const n = ev.key === 'ArrowRight' ? i + 1 : ev.key === 'ArrowLeft' ? i - 1 : ev.key === 'Home' ? 0 : ev.key === 'End' ? TABS.length - 1 : null;
    if (n === null) return;
    ev.preventDefault();
    this.selectTab(TABS[(n + TABS.length) % TABS.length]!.key, true);
  }

  // ---- 表情與動作 ----
  protected setMode(m: Mode): void {
    this.mode.set(m);
    if (m === '3d') void this.openViewer(); // 還沒載入或上次失敗時（重新）載入
  }

  protected openIntro(): void {
    this.introDialog()?.nativeElement.showModal();
  }

  protected choose(kind: KaniKind, key: string): void {
    if (kind === 'expr') {
      this.clip.set('idle');
      this.expression.set(key);
    } else {
      this.clip.set(key);
      const expression = this.doc()?.poses.find((p) => p.key === key)?.expression;
      if (expression) this.expression.set(expression);
    }
    void this.apply();
  }

  /** 左右滑換圖：只在顯示算圖時（看 3D 時左右滑是轉模型） */
  protected swipeStart(ev: PointerEvent): void {
    this.swipeX = this.is3d() ? null : ev.clientX;
  }

  protected swipeEnd(ev: PointerEvent): void {
    if (this.swipeX === null) return;
    const dx = ev.clientX - this.swipeX;
    this.swipeX = null;
    const d = this.doc();
    if (Math.abs(dx) <= 40 || !d) return;
    const kind = this.pickKind();
    const keys = kind === 'expr' ? d.expressions.map((e) => e.key) : ['idle', ...d.poses.map((p) => p.key)];
    const i = keys.indexOf(kind === 'expr' ? this.expression() : this.clip()) + (dx < 0 ? 1 : -1);
    this.choose(kind, keys[(i + keys.length) % keys.length]!);
  }

  /** 把目前選的表情／動作套到 3D 模型上；臉部貼圖蓋上去後才完成 */
  private apply(): Promise<void> {
    const v = this.viewer;
    if (!v) return Promise.resolve();
    // 播動作時退回整隻入鏡（跳躍、探頭才不會跑出畫面）；只換表情就保留目前的縮放
    v.turnTo(0, this.clip() !== 'idle');
    v.play(this.clip());
    return v.setExpression(this.expression());
  }

  protected async openViewer(): Promise<void> {
    if (this.viewerState() === 'loading' || this.viewerState() === 'ready') return;
    const run = ++this.opening;
    this.viewerState.set('loading');
    const host = this.stage()?.nativeElement;
    try {
      if (!host) throw new Error('no stage');
      const { KaniViewer } = await import('./kani-viewer');
      const v = await KaniViewer.create(host.querySelector('.gl') as HTMLElement);
      if (run !== this.opening) return v.dispose(); // 載入途中已離開頁面
      this.viewer = v;
      // 單次動作播完會自己淡回待機（再點一次同一個動作可重播）
      v.onClipChange = (clip) => this.clip.set(clip);
      await this.apply(); // 臉換好再掀開 3D，免得先閃一下內建的表情
      if (run === this.opening) this.viewerState.set('ready');
    } catch (e) {
      console.warn('[profile] 3D 載入失敗，改顯示算圖', e);
      if (run === this.opening) this.viewerState.set('error');
    }
  }

  private closeViewer(): void {
    this.opening++;
    this.viewer?.dispose();
    this.viewer = null;
    if (this.viewerState() !== 'error') this.viewerState.set('idle');
  }

  // ---- 造型細節 ----
  protected selectMark(key: string): void {
    this.mark.set(key);
  }

  /** 依正面圖實際顯示的位置畫標記點與引線 */
  protected drawSpots(): void {
    const stage = this.detailStage()?.nativeElement;
    const img = this.front()?.nativeElement;
    if (!stage || !img) return;
    const s = stage.getBoundingClientRect();
    const r = img.getBoundingClientRect();
    if (!r.width) return;
    for (const [key, [x, y]] of Object.entries(SPOTS)) {
      const pin = stage.querySelector<HTMLElement>(`.pin[data-key="${key}"]`);
      const line = stage.querySelector<SVGPolylineElement>(`polyline[data-key="${key}"]`);
      const dot = stage.querySelector<HTMLElement>(`.spot[data-key="${key}"]`);
      if (!pin || !line || !dot) continue;
      const sx = r.left - s.left + (r.width * x) / 100;
      const sy = r.top - s.top + (r.height * y) / 100;
      const p = pin.getBoundingClientRect();
      const px = (PINS[key]?.side === 'left' ? p.right : p.left) - s.left;
      const py = p.top + p.height / 2 - s.top;
      line.setAttribute('points', `${sx},${sy} ${(px + sx) / 2},${sy} ${px},${py}`);
      dot.style.translate = `${sx}px ${sy}px`;
    }
  }

  // ---- 放大 ----
  protected openZoom(z: Zoom): void {
    this.zoom.set(z);
    this.zoomDialog()?.nativeElement.showModal();
  }

  protected closeZoom(): void {
    this.zoomDialog()?.nativeElement.close();
  }

  ionViewWillLeave(): void {
    this.closeViewer();
    this.closeZoom();
    this.introDialog()?.nativeElement.close();
  }

  ionViewDidEnter(): void {
    window.addEventListener('resize', this.onResize);
    // 返回這頁時（Ionic 會沿用頁面），若正在看 3D 就重新載入
    if (this.tab() === 'about' && this.mode() === '3d' && this.doc()) void this.openViewer();
  }

  ionViewDidLeave(): void {
    window.removeEventListener('resize', this.onResize);
  }

  ngOnDestroy(): void {
    window.removeEventListener('resize', this.onResize);
    this.closeViewer();
  }
}
