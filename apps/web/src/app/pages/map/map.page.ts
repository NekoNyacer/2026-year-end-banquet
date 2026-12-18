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
}

/** 園區地圖＝功能首頁（規格 §5.3）：五個入口、目前節目、賓果狀態、頁尾短網址與聲明 */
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
      <main class="page-pad flex flex-col gap-3.5">
        <a class="card card-border card-line bg-base-100" routerLink="/schedule" [routerDirection]="tabNav.directionTo('schedule')" [routerAnimation]="tabTransition">
          <div class="card-body gap-1 p-4">
            <p class="flex items-center gap-2.5 text-[15px] font-bold text-muted">
              @switch (now().status) {
                @case ('live') {
                  <span class="badge badge-primary font-bold">進行中</span>
                }
                @case ('before') {
                  <span class="badge border-0 bg-base-300 font-bold">即將開始</span>
                }
                @default {
                  <span class="badge badge-ghost font-bold">已結束</span>
                }
              }
              {{ now().range }}
            </p>
            <p class="mt-1 text-[22px] font-black">{{ now().title }}</p>
            @if (now().next) {
              <p class="text-[15px] text-muted">{{ now().next }}</p>
            }
          </div>
        </a>

        <nav class="grid grid-cols-2 gap-3" aria-label="園區設施">
          @for (t of tiles; track t.path) {
            <a
              class="card card-border card-line bg-base-100 active:scale-[0.98] transition-transform"
              [routerLink]="t.path"
              [routerDirection]="t.tab ? tabNav.directionTo(t.tab) : 'forward'"
              [routerAnimation]="t.tab ? tabTransition : undefined"
            >
              <div class="card-body items-center justify-end gap-2 px-2 pt-3 pb-3.5 min-h-32">
                <img [src]="t.img" alt="" class="w-[78px] h-[72px] object-contain" />
                <span class="text-lg font-black">{{ t.label }}</span>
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
              ・第 {{ s.table }} 桌 {{ s.seat }} 號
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
    { path: '/schedule', label: '節目表', img: 'assets/img/carousel.png', tab: 'schedule' },
    { path: '/menu', label: '桌菜菜單', img: 'assets/img/balloon.png', tab: 'menu' },
    { path: '/winners', label: '得獎名單', img: 'assets/img/ferris-wheel.png', tab: 'winners' },
    { path: '/profile', label: '角色介紹', img: 'assets/img/sheep-face.png' },
    { path: '/photo', label: '吉祥物拍照', img: 'assets/img/sheep-cloud-b.png' },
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
