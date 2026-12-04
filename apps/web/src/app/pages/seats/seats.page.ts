import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonContent, IonHeader, IonRouterLinkWithHref } from '@ionic/angular';
import { loadContent, type HallTable, type VenueDoc } from '../../core/content';
import { Identity } from '../../core/identity';
import { PageHeader } from '../../shared/page-header';

type View = 'hall' | 'foyer';

const TABLE_R = 22;

/** 深色底配白字、淺色底配深藍字（相對亮度門檻） */
function inkFor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#253557';
  const n = parseInt(m[1], 16);
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return L < 0.35 ? '#ffffff' : '#253557';
}

/**
 * 座位表：員工只需要知道自己是哪一桌。
 * 「宴會廳」頁籤畫出全場桌位並標出自己那桌（手機上自動捲到該桌）；
 * 「6F 場外」頁籤是場外攤位動線圖。版面資料在 assets/content/venue.json。
 */
@Component({
  selector: 'app-seats-page',
  imports: [IonHeader, IonContent, RouterLink, IonRouterLinkWithHref, PageHeader],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-header class="ion-no-border">
      <app-page-header title="座位表" kicker="SEATING" art="assets/img/signpost.png" />
    </ion-header>

    <ion-content>
      <main class="page-pad flex flex-col gap-3.5">
        @if (!identity.empId()) {
          <section class="card card-border card-line bg-base-100 text-center">
            <div class="card-body items-center gap-2 py-5">
              <p class="text-xl font-black">輸入員工編號，查你的桌次</p>
              <a class="btn btn-primary px-7" routerLink="/" routerDirection="root">回大門輸入</a>
            </div>
          </section>
        } @else if (rosterFailed()) {
          <div role="alert" class="alert alert-error alert-soft">名冊暫時無法載入，請稍後再試。</div>
        } @else if (identity.seat(); as s) {
          <section class="card card-border card-line bg-base-100 text-center" aria-live="polite">
            <div class="card-body items-center gap-0.5 py-5">
              <p class="text-[15px] font-bold text-muted">員工編號 {{ identity.empId() }}</p>
              <p class="text-[44px] leading-tight font-black text-primary">第 {{ s.table }} 桌</p>
              @if (myDept(); as d) {
                <p class="flex items-center gap-1.5 text-[15px] font-bold">
                  <span class="inline-block size-3 rounded-full" [style.background]="d.color"></span>{{ d.name }}
                </p>
              }
            </div>
          </section>
        } @else if (identity.roster()) {
          <div role="alert" class="alert alert-warning alert-soft">
            名冊裡找不到員工編號 {{ identity.empId() }}。
            <a class="font-bold underline" routerLink="/" routerDirection="root">回大門重新輸入</a>
          </div>
        } @else {
          <div class="flex justify-center py-6"><span class="loading loading-dots loading-lg text-secondary"></span></div>
        }

        <div role="tablist" class="tabs tabs-box bg-base-300 p-1">
          <button type="button" role="tab" class="tab flex-1 text-base font-bold" [class.tab-active]="view() === 'hall'" [attr.aria-selected]="view() === 'hall'" (click)="view.set('hall')">
            宴會廳桌位
          </button>
          <button type="button" role="tab" class="tab flex-1 text-base font-bold" [class.tab-active]="view() === 'foyer'" [attr.aria-selected]="view() === 'foyer'" (click)="view.set('foyer')">
            6F 場外活動
          </button>
        </div>

        @if (venueFailed()) {
          <div role="alert" class="alert alert-error alert-soft">場地圖暫時無法載入，請稍後再試。</div>
        } @else if (venue(); as v) {
          @if (view() === 'hall') {
            <section class="card card-border card-line bg-base-100 overflow-hidden">
              <div class="flex items-center justify-between gap-2 px-4 pt-3">
                <p class="font-black">{{ v.hall.name }}</p>
                <button type="button" class="btn btn-sm btn-ghost font-bold" (click)="fit.set(!fit())">
                  {{ fit() ? '放大看' : '看全場' }}
                </button>
              </div>
              <div #scroller class="overflow-x-auto overscroll-x-contain px-2 pb-3">
                <svg
                  [attr.viewBox]="'0 0 ' + v.hall.width + ' ' + v.hall.height"
                  [style.width]="fit() ? '100%' : '860px'"
                  class="block h-auto max-w-none"
                  role="img"
                  [attr.aria-label]="hallLabel()"
                >
                  @for (r of v.hall.screens; track $index) {
                    <rect [attr.x]="r.x" [attr.y]="r.y" [attr.width]="r.w" [attr.height]="r.h" fill="#f4f6fa" stroke="#9aa3b5" stroke-width="2" />
                    <text [attr.x]="r.x + r.w / 2" [attr.y]="r.y + 24" text-anchor="middle" font-size="17" font-weight="700" fill="#6f7486">螢幕</text>
                  }
                  <rect [attr.x]="v.hall.stage.x" [attr.y]="v.hall.stage.y" [attr.width]="v.hall.stage.w" [attr.height]="v.hall.stage.h" fill="#ffffff" stroke="#253557" stroke-width="2.5" />
                  <text [attr.x]="v.hall.stage.x + v.hall.stage.w / 2" [attr.y]="v.hall.stage.y + v.hall.stage.h / 2 + 8" text-anchor="middle" font-size="22" font-weight="900" fill="#253557">{{ v.hall.stage.label }}</text>
                  @for (h of v.hall.headTables; track $index) {
                    <circle [attr.cx]="h.x" [attr.cy]="h.y" r="40" fill="#1d2e5c" />
                    <text [attr.x]="h.x" [attr.y]="h.y + 7" text-anchor="middle" font-size="20" font-weight="900" fill="#ffffff">{{ h.label }}</text>
                  }

                  @for (t of tables(); track t.t) {
                    <g [attr.opacity]="mine() && !t.mine ? 0.5 : 1">
                      <circle [attr.cx]="t.x" [attr.cy]="t.y" [attr.r]="r" [attr.fill]="t.fill" [attr.stroke]="t.fill === '#ffffff' ? '#d9dde6' : 'none'" stroke-width="1.5" />
                      <text [attr.x]="t.x" [attr.y]="t.y + 5" text-anchor="middle" font-size="14" font-weight="800" [attr.fill]="t.ink">{{ t.t }}</text>
                    </g>
                  }

                  @for (d of v.hall.depts; track d.key) {
                    <text
                      [attr.x]="d.x"
                      [attr.y]="d.y"
                      text-anchor="middle"
                      font-size="17"
                      font-weight="900"
                      [attr.fill]="labelInk(d.color)"
                      stroke="#ffffff"
                      stroke-width="4"
                      paint-order="stroke"
                      [attr.opacity]="mine() && myDept()?.key !== d.key ? 0.55 : 1"
                    >{{ d.name }}</text>
                  }

                  @if (mine(); as m) {
                    <circle class="pulse" [attr.cx]="m.x" [attr.cy]="m.y" [attr.r]="r + 10" fill="none" stroke="#ffd166" stroke-width="5" />
                    <circle [attr.cx]="m.x" [attr.cy]="m.y" [attr.r]="r + 3" fill="#dd403b" stroke="#ffffff" stroke-width="3" />
                    <text [attr.x]="m.x" [attr.y]="m.y + 6" text-anchor="middle" font-size="17" font-weight="900" fill="#ffffff">{{ m.t }}</text>
                    <g [attr.transform]="'translate(' + m.x + ' ' + (m.y - r - 16) + ')'">
                      <rect x="-26" y="-26" width="52" height="24" rx="12" fill="#253557" />
                      <path d="M-6 -2 L0 6 L6 -2 Z" fill="#253557" />
                      <text y="-9" text-anchor="middle" font-size="14" font-weight="900" fill="#ffffff">你在這</text>
                    </g>
                  }

                  @for (x of v.hall.exits; track $index) {
                    <g [attr.transform]="'translate(' + x + ' ' + (v.hall.height - 14) + ')'">
                      <path d="M-70 0 H-28 M28 0 H70 M-70 -6 V6 M70 -6 V6" stroke="#253557" stroke-width="2" fill="none" />
                      <text y="5" text-anchor="middle" font-size="14" font-weight="800" fill="#253557">出入口</text>
                    </g>
                  }
                </svg>
              </div>
              @if (identity.seat() && !mine()) {
                <p class="px-4 pb-3 text-sm text-muted">第 {{ identity.seat()!.table }} 桌的位置尚未標在圖上，請洽現場工作人員。</p>
              }
            </section>
          } @else {
            <section class="card card-border card-line bg-base-100">
              <div class="card-body gap-3 p-4">
                <p class="font-black">{{ v.foyer.name }} 場外動線</p>
                <svg viewBox="0 0 450 620" class="mx-auto w-full max-w-sm" role="img" aria-label="6F 場外活動配置圖">
                  <!-- 走廊與牆 -->
                  <path d="M42 20 H318 V620 H72 V345 H42 Z" fill="#f4f8fc" />
                  <path d="M42 20 V345 M72 345 V615 H300 M318 20 V196 M318 228 V422 M318 454 V615" stroke="#253557" stroke-width="3" fill="none" />
                  <!-- 宴會廳 -->
                  <rect x="330" y="20" width="110" height="595" rx="10" fill="#e3f1fa" stroke="#3a9ed7" stroke-width="2" />
                  @for (c of hallChars(); track $index) {
                    <text x="385" [attr.y]="250 + $index * 34" text-anchor="middle" font-size="28" font-weight="900" fill="#253557">{{ c }}</text>
                  }
                  <text x="385" y="210" text-anchor="middle" font-size="15" font-weight="700" fill="#3a9ed7">宴會廳</text>
                  @for (y of [212, 438]; track y) {
                    <path [attr.d]="'M296 ' + y + ' H338 M330 ' + (y - 7) + ' L340 ' + y + ' L330 ' + (y + 7)" stroke="#253557" stroke-width="2.5" fill="none" />
                    <text x="270" [attr.y]="y + 26" text-anchor="middle" font-size="13" font-weight="700" fill="#253557">進出場</text>
                  }
                  <!-- 電扶梯與電梯 -->
                  <rect x="48" y="278" width="92" height="64" fill="#ffffff" stroke="#253557" stroke-width="2" />
                  @for (i of stairs; track i) {
                    <line [attr.x1]="56 + i * 8" y1="284" [attr.x2]="56 + i * 8" y2="336" stroke="#b7bfcc" stroke-width="1.5" />
                  }
                  <path d="M122 380 V352 M114 360 L122 350 L130 360" stroke="#253557" stroke-width="2.5" fill="none" />
                  <text x="122" y="400" text-anchor="middle" font-size="13" font-weight="700" fill="#253557">出入口</text>

                  <rect x="88" y="484" width="26" height="26" fill="#ffffff" stroke="#253557" stroke-width="2" />
                  <path d="M96 490 V504 M106 490 V504" stroke="#253557" stroke-width="2" />
                  <path d="M124 497 H156 M148 490 L158 497 L148 504" stroke="#253557" stroke-width="2.5" fill="none" />
                  <text x="101" y="530" text-anchor="middle" font-size="13" font-weight="700" fill="#253557">電梯出入口</text>

                  <rect x="122" y="562" width="104" height="34" fill="#ffffff" stroke="#253557" stroke-width="2" />
                  @for (i of stairs; track i) {
                    <line [attr.x1]="130 + i * 9" y1="566" [attr.x2]="130 + i * 9" y2="592" stroke="#b7bfcc" stroke-width="1.5" />
                  }
                  <path d="M286 566 H244 M252 559 L242 566 L252 573" stroke="#253557" stroke-width="2.5" fill="none" />
                  <text x="268" y="590" text-anchor="middle" font-size="13" font-weight="700" fill="#253557">出入口</text>

                  @for (s of v.foyer.stations; track $index; let i = $index) {
                    <circle [attr.cx]="s.x" [attr.cy]="s.y" r="27" [attr.fill]="s.color" stroke="#ffffff" stroke-width="3" />
                    <text [attr.x]="s.x" [attr.y]="s.y + 8" text-anchor="middle" font-size="22" font-weight="900" fill="#253557">{{ i + 1 }}</text>
                    <text [attr.x]="s.x" [attr.y]="s.y + 46" text-anchor="middle" font-size="14" font-weight="800" fill="#253557" stroke="#f4f8fc" stroke-width="4" paint-order="stroke">{{ s.name }}</text>
                  }
                </svg>

                <ol class="flex flex-col">
                  @for (s of v.foyer.stations; track $index; let i = $index) {
                    <li class="flex items-start gap-3 py-2.5" [class.border-t]="i > 0" [class.border-line]="i > 0">
                      <span class="grid size-8 shrink-0 place-items-center rounded-full font-black" [style.background]="s.color">{{ i + 1 }}</span>
                      <span class="flex-1">
                        <span class="block text-lg font-bold">{{ s.name }}</span>
                        <span class="block text-[15px] text-muted">{{ s.desc || '活動說明即將公布' }}</span>
                      </span>
                    </li>
                  }
                </ol>
              </div>
            </section>
          }
          @if (v.note) {
            <p class="fine-print">{{ v.note }}</p>
          }
        } @else {
          <div class="flex justify-center py-10"><span class="loading loading-dots loading-lg text-secondary"></span></div>
        }
        <p class="fine-print">座位安排以現場指引為準</p>
      </main>
    </ion-content>
  `,
  styles: `
    .pulse {
      transform-box: fill-box;
      transform-origin: center;
      animation: pulse 1.6s ease-out infinite;
    }
    @keyframes pulse {
      from {
        transform: scale(0.8);
        opacity: 1;
      }
      to {
        transform: scale(1.5);
        opacity: 0;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .pulse {
        animation: none;
      }
    }
  `,
})
export class SeatsPage {
  protected readonly identity = inject(Identity);
  protected readonly rosterFailed = signal(false);
  protected readonly venue = signal<VenueDoc | null>(null);
  protected readonly venueFailed = signal(false);
  protected readonly view = signal<View>('hall');
  /** true＝整張圖縮到螢幕寬；false＝放大、可左右捲動（預設，桌號才看得清楚） */
  protected readonly fit = signal(false);
  protected readonly r = TABLE_R;
  protected readonly stairs = Array.from({ length: 11 }, (_, i) => i);
  protected readonly labelInk = (hex: string) => (inkFor(hex) === '#ffffff' ? hex : '#6f5a3a');

  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');

  protected readonly hallChars = computed(() => [...(this.venue()?.hall.name ?? '')]);

  protected readonly tables = computed(() => {
    const v = this.venue();
    if (!v) return [];
    const colors = new Map(v.hall.depts.map((d) => [d.key, d.color]));
    const myT = this.identity.seat()?.table;
    return v.hall.tables.map((t: HallTable) => {
      const fill = (t.d && colors.get(t.d)) || t.color || '#ffffff';
      return { ...t, fill, ink: inkFor(fill), mine: myT !== undefined && t.t === String(myT) };
    });
  });

  protected readonly mine = computed(() => this.tables().find((t) => t.mine) ?? null);

  protected readonly myDept = computed(() => {
    const d = this.mine()?.d;
    return d ? (this.venue()?.hall.depts.find((x) => x.key === d) ?? null) : null;
  });

  protected readonly hallLabel = computed(() => {
    const m = this.mine();
    return m ? `宴會廳桌位圖，你在第 ${m.t} 桌` : '宴會廳桌位圖';
  });

  constructor() {
    if (this.identity.empId() && !this.identity.roster()) {
      this.identity.ensureRoster().catch(() => this.rosterFailed.set(true));
    }
    loadContent<VenueDoc>('venue')
      .then((v) => this.venue.set(v))
      .catch(() => this.venueFailed.set(true));

    // 放大模式下，把自己那桌捲到畫面中央
    effect(() => {
      const el = this.scroller()?.nativeElement;
      const m = this.mine();
      const v = this.venue();
      if (!el || !m || !v || this.fit() || this.view() !== 'hall') return;
      requestAnimationFrame(() => {
        const scale = el.scrollWidth / v.hall.width;
        el.scrollLeft = m.x * scale - el.clientWidth / 2;
      });
    });
  }
}
