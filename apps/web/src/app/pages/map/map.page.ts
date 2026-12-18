import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonContent, IonHeader, IonRouterLinkWithHref } from '@ionic/angular';
import { environment } from '../../../environments/environment';
import { loadContent, type ScheduleDoc } from '../../core/content';
import { BingoSource } from '../../core/bingo-source';
import { Identity } from '../../core/identity';
import { scheduleState, sortByTime } from '../../core/time';
import { TabNav, tabTransition, type TabKey } from '../../shared/tab-nav';

interface Tile {
  path: string;
  label: string;
  img: string;
  /** 入口同時是導覽列上的分頁時填；換頁的方向與轉場依導覽列順序（見 TabNav） */
  tab?: TabKey;
  /** 橫跨兩欄 */
  wide?: boolean;
}

/** 園區地圖＝功能首頁（規格 §5.3）：舞台卡（目前節目＋節目表入口）、座位表（直接顯示自己的桌號）等入口，格子撐滿畫面 */
@Component({
  selector: 'app-map-page',
  imports: [IonHeader, IonContent, RouterLink, IonRouterLinkWithHref],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-header class="ion-no-border">
      <header class="map-hero carnival-sky text-center">
        <img class="mx-auto w-[min(268px,72vw)] h-auto" src="assets/img/logo-sign.png" alt="Dream Carnival 夢想嘉年華" width="268" height="79" />
        <p class="mt-2.5 text-[15px] font-bold text-white">{{ env.event.subtitle }}</p>
        <span class="bunting" aria-hidden="true"></span>
      </header>
    </ion-header>

    <ion-content>
      <main class="page-pad flex min-h-full flex-col gap-3.5">
        <a class="stage" routerLink="/schedule" [routerDirection]="tabNav.directionTo('schedule')" [routerAnimation]="tabTransition">
          <p class="stage-marquee">
            @switch (now().status) {
              @case ('live') {
                <span class="stage-live"><i aria-hidden="true"></i>進行中</span>
              }
              @case ('before') {
                <span class="stage-chip">即將開始</span>
              }
              @default {
                <span class="stage-chip">已結束</span>
              }
            }
            @if (now().range) {
              <span>{{ now().range }}</span>
            }
            <span class="stage-more">
              節目表
              <svg viewBox="0 0 24 24" class="size-4 fill-none stroke-current stroke-[2.8]" aria-hidden="true">
                <path d="M9 5l7 7-7 7" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </span>
          </p>
          <div class="stage-main">
            <div class="min-w-0 flex-1">
              <p class="text-[22px] font-black leading-tight">{{ now().title }}</p>
              @if (now().next) {
                <p class="mt-1.5 text-[15px] font-bold text-muted">{{ now().next }}</p>
              }
            </div>
            <img src="assets/img/carousel.png" alt="" class="stage-art" />
          </div>
        </a>

        <nav class="grid min-h-0 flex-1 grid-cols-2 grid-rows-[minmax(132px,3fr)_minmax(132px,3fr)_minmax(88px,2fr)] gap-3" aria-label="園區設施">
          @for (t of tiles; track t.path) {
            <a
              class="card card-border card-line bg-base-100 active:scale-[0.98] transition-transform"
              [class.col-span-2]="t.wide"
              [routerLink]="t.path"
              [routerDirection]="t.tab ? tabNav.directionTo(t.tab) : 'forward'"
              [routerAnimation]="t.tab ? tabTransition : undefined"
            >
              <div
                [class]="
                  t.wide
                    ? 'card-body min-h-0 flex-row items-center justify-center gap-5 px-4 py-2'
                    : 'card-body min-h-0 items-center justify-center gap-1.5 px-2 py-3'
                "
              >
                <!-- 圖片不撐高格子：格子高度由版面分配，圖片在剩下的空間裡等比縮放 -->
                <span class="relative min-h-0 self-stretch" [class]="t.wide ? 'w-[104px] shrink-0' : 'flex-1'">
                  @if (t.tab === 'seats') {
                    <!-- 座位表：一塊路牌，桌次直接寫在牌子上（文字區對齊 sign-table.svg 的藍底） -->
                    <span class="table-sign">
                      <img src="assets/img/sign-table.svg" alt="" class="absolute inset-0 size-full" />
                      <span class="table-sign-text">
                        @if (identity.seat(); as s) {
                          第 {{ s.table }} 桌
                        } @else if (identity.empId()) {
                          查看桌次
                        } @else {
                          輸入編號
                        }
                      </span>
                    </span>
                  } @else {
                    <img [src]="t.img" alt="" class="absolute inset-0 size-full object-contain" />
                  }
                </span>
                <span class="flex shrink-0 flex-col items-center">
                  <span class="text-xl font-black">{{ t.label }}</span>
                </span>
              </div>
            </a>
          }
        </nav>
<!-- 
        <a class="bingo flex items-center gap-3 rounded-box px-4 py-4" routerLink="/bingo" routerDirection="root">
          <svg viewBox="0 0 24 24" class="size-7 shrink-0 fill-none stroke-primary stroke-[1.8]" aria-hidden="true">
            <path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8L12 3.2Z" stroke-linejoin="round" />
          </svg>
          <span class="flex flex-1 flex-col">
            <span class="text-lg font-black">賓果大挑戰</span>
            <span class="text-sm text-muted">{{ bingoText() }}</span>
          </span>
          <span class="badge font-bold" [class]="bingoBadgeClass()">{{ bingoLabel() }}</span>
        </a> -->

        <p class="text-center text-sm font-bold text-muted">
          @if (identity.empId(); as id) {
            員工編號 {{ id }}
            @if (identity.seat(); as s) {
              ・第 {{ s.table }} 桌
            }
            ・<a class="underline underline-offset-2" routerLink="/" routerDirection="root">更換</a>
          } @else {
            <a class="underline underline-offset-2" routerLink="/" routerDirection="root">輸入員工編號</a>，取得賓果卡與座位
          }
        </p>

        <!-- <footer class="mt-4"> -->
          <!-- <p class="mb-1 text-center font-bold tracking-wider">{{ env.shortUrl }}</p> -->
          <!-- <p class="fine-print">中獎結果以最終主辦方公告為準</p> -->
        <!-- </footer> -->
      </main>
    </ion-content>
  `,
  styles: `
    /* 舞台卡：紙色票券＋紅色跑馬燈頂條（金色燈泡），和深藍頁首拉開；整張卡是節目表入口 */
    .stage {
      display: block;
      overflow: hidden;
      border: 2px solid var(--color-navy);
      border-radius: var(--radius-box);
      background: var(--color-base-100);
      box-shadow:
        0 6px 0 rgba(199, 40, 45, 0.85),
        0 14px 26px rgba(8, 43, 82, 0.12);
      transition: transform 0.15s;
    }
    .stage:active {
      transform: scale(0.985);
    }
    .stage-marquee {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 14px 12px 8px 16px;
      background:
        radial-gradient(circle, var(--color-gold-bright) 0 2.5px, transparent 3px) 4px 4px / 16px 8px repeat-x,
        linear-gradient(180deg, #d9403f, var(--color-red));
      color: #fff;
      font-size: 16px;
      font-weight: 800;
    }
    .stage-main {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 12px 12px 18px;
      color: var(--color-navy);
    }
    .stage-art {
      flex: none;
      width: 68px;
      height: auto;
    }
    .stage-more {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      margin-left: auto;
      color: var(--color-gold-bright);
      font-size: 15px;
    }
    .stage-chip,
    .stage-live {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 1px 11px;
      border-radius: 999px;
      font-size: 14px;
      font-weight: 800;
    }
    .stage-chip {
      background: var(--color-base-100);
      color: var(--color-navy);
    }
    .stage-live {
      background: var(--color-navy);
      border: 2px solid var(--color-gold-bright);
      padding: 0 10px;
      color: #fff;
    }
    .stage-live i {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--color-gold-bright);
      animation: stage-pulse 1.6s ease-in-out infinite;
    }
    @keyframes stage-pulse {
      50% {
        opacity: 0.25;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .stage-live i {
        animation: none;
      }
    }
    .table-sign {
      position: absolute;
      inset: 0;
      margin: auto;
      height: 100%;
      max-width: 100%;
      aspect-ratio: 200 / 116;
      container-type: size;
    }
    .table-sign-text {
      position: absolute;
      top: 24%;
      bottom: 26%;
      left: 17%;
      right: 17%;
      display: flex;
      align-items: center;
      justify-content: center;
      white-space: nowrap;
      color: #fff;
      font-size: 25cqh;
      font-weight: 900;
      line-height: 1;
      text-shadow: 0 2px 0 rgba(4, 31, 62, 0.35);
    }
    .map-hero {
      padding: calc(env(safe-area-inset-top, 0px) + 18px) 16px 18px;
    }
    .bingo {
      background: var(--color-base-100);
      border: 2px dashed rgba(199, 40, 45, 0.45);
      box-shadow: 0 6px 0 rgba(245, 185, 66, 0.2);
    }
  `,
})
export class MapPage implements OnDestroy {
  protected readonly env = environment;
  protected readonly tabNav = inject(TabNav);
  protected readonly tabTransition = tabTransition;
  protected readonly tiles: Tile[] = [
    { path: '/seats', label: '座位表', img: 'assets/img/signpost.png', tab: 'seats' },
    { path: '/menu', label: '桌菜菜單', img: 'assets/img/balloon.png', tab: 'menu' },
    { path: '/winners', label: '得獎名單', img: 'assets/img/ferris-wheel.png', tab: 'winners' },
    { path: '/profile', label: '角色介紹', img: 'assets/img/sheep-face.png' },
    { path: '/photo', label: '吉祥物拍照', img: 'assets/img/camera.svg', wide: true },
  ];

  private readonly schedule = signal<ScheduleDoc | null>(null);
  private readonly clock = signal(Date.now());
  protected readonly identity = inject(Identity);
  private readonly bingoSrc = inject(BingoSource);
  private readonly timer = setInterval(() => this.clock.set(Date.now()), 30_000);

  protected readonly now = computed(() => {
    const doc = this.schedule();
    if (!doc) return { status: 'before' as const, range: '', title: '節目表載入中…', next: '' };
    const items = sortByTime(doc.items);
    const st = scheduleState(items, environment.event.date, this.clock());
    const range = (i: number) => {
      const it = items[i];
      if (!it) return '';
      const nxt = items[i + 1];
      return nxt ? `${it.time} – ${nxt.time}` : it.time;
    };
    if (st.status === 'after') return { status: 'after' as const, range: '', title: '活動已結束，感謝參與', next: '' };
    const idx = st.status === 'live' ? st.current : st.next;
    const nextItem = items[idx + 1];
    return {
      status: st.status,
      range: range(idx),
      title: items[idx]?.title ?? '',
      next: nextItem ? `下一個：${nextItem.time} ${nextItem.title}` : '',
    };
  });

  protected readonly bingoLabel = computed(() => (this.bingoSrc.drawn().length ? '進行中' : '即將開始'));
  protected readonly bingoBadgeClass = computed(() => (this.bingoSrc.drawn().length ? 'badge-primary' : 'badge-accent'));
  protected readonly bingoText = computed(() => {
    const n = this.bingoSrc.drawn().length;
    return n ? `已開出 ${n} 個號碼，看看你連線了嗎` : '各階段會公布號碼，先看看你的卡';
  });

  constructor() {
    loadContent<ScheduleDoc>('schedule')
      .then((d) => this.schedule.set(d))
      .catch(() => this.schedule.set({ updatedAt: '', note: '', items: [] }));
    this.bingoSrc.refreshIfStale();
    if (this.identity.empId()) this.identity.ensureRoster().catch(() => undefined);
  }

  ngOnDestroy(): void {
    clearInterval(this.timer);
  }
}
