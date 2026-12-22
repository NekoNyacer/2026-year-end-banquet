import { ChangeDetectionStrategy, Component, ElementRef, Injector, OnDestroy, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { Location } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { IonContent, IonHeader, IonRouterLinkWithHref, type ViewWillLeave } from '@ionic/angular';
import { loadContent, type KaniDoc, type KaniItem } from '../../core/content';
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

type TabKey = 'about' | 'gallery' | 'style';
type Kind = 'expr' | 'pose';

const TABS: { key: TabKey; label: string }[] = [
  { key: 'about', label: '認識卡尼' },
  { key: 'gallery', label: '表情動作' },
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
  ear: [79, 22],
  wool: [38, 13],
  cuff: [85, 60],
};

/**
 * 角色介紹（卡尼）：照 Kani-Wireframe.html 分成三個分頁——認識卡尼／表情動作／造型細節。
 * 「表情動作」是鎖住不捲動的滿版 three.js 3D 模型（打開該分頁才載入）：上方浮動按鈕開彈窗挑表情／動作；
 * 載入前或不支援 WebGL 時顯示算圖（左右滑換圖）。
 * 「造型細節」是靜態正面算圖加四個固定標記。
 * 文字在 assets/content/kani.json，圖片在 assets/kani/img（Blender 算圖），3D 素材在 assets/kani/3d。
 */
@Component({
  selector: 'app-profile',
  imports: [IonHeader, IonContent, RouterLink, IonRouterLinkWithHref],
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

  // 分頁（網址 ?tab=gallery 可直接打開某一頁）
  protected readonly tab = signal<TabKey>('about');

  // 表情動作
  /** 最後一次挑的是表情還是動作（決定算圖顯示哪一張） */
  protected readonly kind = signal<Kind>('expr');
  private readonly picks = signal<Record<Kind, number>>({ expr: 0, pose: 0 });
  protected readonly list = computed(() => this.itemsOf(this.kind()));
  protected readonly index = computed(() => this.picks()[this.kind()]);
  protected readonly current = computed(() => this.list()[this.index()]);
  protected readonly prefix = computed(() => (this.kind() === 'expr' ? 'expr_' : 'pose_'));
  private swipeX: number | null = null;

  // 挑表情／動作的彈窗
  private readonly content = viewChild(IonContent);
  private readonly pickerDialog = viewChild<ElementRef<HTMLDialogElement>>('pickerDialog');
  protected readonly pickerKind = signal<Kind>('expr');
  protected readonly pickerList = computed(() => this.itemsOf(this.pickerKind()));

  // 3D（表情動作分頁）
  private readonly stage = viewChild<ElementRef<HTMLElement>>('stage');
  private viewer: KaniViewer | null = null;
  private opening = 0;
  protected readonly viewerState = signal<'idle' | 'loading' | 'ready' | 'error'>('idle');
  /** 3D 模型目前的動作與表情（寫在舞台的 data- 屬性上，方便測試確認） */
  protected readonly shown = signal({ clip: '', expression: '' });
  /** 浮動按鈕上顯示的目前表情 */
  protected readonly expressionNow = computed(() => {
    const all = this.doc()?.expressions ?? [];
    // 沒有 3D 時看的是算圖：挑了動作就顯示那張算圖用的表情
    const key = this.viewerState() === 'ready' ? this.shown().expression : this.poseNow()?.expression;
    return all.find((e) => e.key === key) ?? all[this.picks().expr];
  });
  /** 浮動按鈕上顯示的目前動作；待機（含單次動作播完）時沒有 */
  protected readonly poseNow = computed(() => {
    if (this.kind() !== 'pose' || (this.viewerState() === 'ready' && this.shown().clip === 'idle')) return undefined;
    return this.doc()?.poses[this.picks().pose];
  });
  protected readonly pickedKey = computed(() => (this.pickerKind() === 'expr' ? this.expressionNow() : this.poseNow())?.key);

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
        const wink = d.expressions.findIndex((e) => e.key === 'wink');
        this.picks.set({ expr: Math.max(0, wink), pose: 0 });
        this.mark.set(d.details[0]?.key ?? '');
        this.doc.set(d);
        // 網址直接開「表情動作」：等舞台元素畫出來再載入 3D
        if (this.tab() === 'gallery') afterNextRender(() => void this.openViewer(), { injector: this.injector });
      })
      .catch(() => this.error.set(true));
    fetch(`${this.img}palette.json`, { cache: 'no-cache' })
      .then((r) => (r.ok ? (r.json() as Promise<Swatch[]>) : []))
      .then((p) => this.palette.set(p))
      .catch(() => undefined);
  }

  // ---- 分頁 ----
  protected selectTab(key: TabKey, focus = false): void {
    // 表情動作鎖住不捲動：切過去前先回頂端，免得沿用別頁捲到一半的位置
    if (key === 'gallery') void this.content()?.scrollToTop(0);
    this.tab.set(key);
    this.location.replaceState('/profile', key === 'about' ? '' : `tab=${key}`);
    if (focus) document.getElementById(`kani-tab-${key}`)?.focus();
    if (key === 'gallery') void this.openViewer();
    if (key === 'style') requestAnimationFrame(() => this.drawSpots());
  }

  protected tabKey(ev: KeyboardEvent): void {
    const i = TABS.findIndex((t) => t.key === this.tab());
    const n = ev.key === 'ArrowRight' ? i + 1 : ev.key === 'ArrowLeft' ? i - 1 : ev.key === 'Home' ? 0 : ev.key === 'End' ? TABS.length - 1 : null;
    if (n === null) return;
    ev.preventDefault();
    this.selectTab(TABS[(n + TABS.length) % TABS.length]!.key, true);
  }

  // ---- 表情動作 ----
  private itemsOf(k: Kind): KaniItem[] {
    return (k === 'expr' ? this.doc()?.expressions : this.doc()?.poses) ?? [];
  }

  protected openPicker(k: Kind): void {
    this.pickerKind.set(k);
    this.pickerDialog()?.nativeElement.showModal();
  }

  protected closePicker(): void {
    this.pickerDialog()?.nativeElement.close();
  }

  protected choose(k: Kind, i: number): void {
    const len = this.itemsOf(k).length;
    if (!len) return;
    this.kind.set(k);
    this.picks.update((p) => ({ ...p, [k]: (i + len) % len }));
    void this.apply();
    this.closePicker();
  }

  /** 左右滑換圖：只在顯示算圖時（3D 載好後左右滑是轉模型） */
  protected swipeStart(ev: PointerEvent): void {
    this.swipeX = this.viewerState() === 'ready' ? null : ev.clientX;
  }

  protected swipeEnd(ev: PointerEvent): void {
    if (this.swipeX === null) return;
    const dx = ev.clientX - this.swipeX;
    this.swipeX = null;
    if (Math.abs(dx) > 40) this.choose(this.kind(), this.index() + (dx < 0 ? 1 : -1));
  }

  protected zoomCurrent(): void {
    const it = this.current();
    if (!it) return;
    const pose = this.kind() === 'pose';
    this.openZoom({ src: this.img + this.prefix() + it.key + '.webp', alt: it.label, w: pose ? 900 : 640, h: pose ? 1100 : 640 });
  }

  /** 把目前選的表情／動作套到 3D 模型上；臉部貼圖蓋上去後才完成 */
  private apply(): Promise<void> {
    const v = this.viewer;
    const it = this.current();
    if (!v || !it) return Promise.resolve();
    const pose = this.kind() === 'pose' ? (it as KaniDoc['poses'][number]) : null;
    const clip = pose ? pose.key : 'idle';
    const expression = pose ? (pose.expression ?? this.shown().expression) : it.key;
    // 播動作時退回整隻入鏡（跳躍、探頭才不會跑出畫面）；只換表情就保留目前的縮放
    v.turnTo(0, !!pose);
    v.play(clip);
    this.shown.set({ clip, expression });
    return v.setExpression(expression);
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
      // 單次動作播完會自己淡回待機（從彈窗再點一次同一個動作可重播）
      v.onClipChange = (clip) => this.shown.update((x) => ({ ...x, clip }));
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
    this.closePicker();
  }

  ionViewDidEnter(): void {
    window.addEventListener('resize', this.onResize);
    // 返回這頁時（Ionic 會沿用頁面），若停在表情動作就重新載入 3D
    if (this.tab() === 'gallery' && this.doc()) void this.openViewer();
  }

  ionViewDidLeave(): void {
    window.removeEventListener('resize', this.onResize);
  }

  ngOnDestroy(): void {
    window.removeEventListener('resize', this.onResize);
    this.closeViewer();
  }
}
