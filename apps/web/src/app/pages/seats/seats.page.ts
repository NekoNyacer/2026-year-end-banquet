import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonContent, IonHeader, IonRouterLinkWithHref } from '@ionic/angular';
import { Identity } from '../../core/identity';
import { PageHeader } from '../../shared/page-header';

interface SeatDot {
  n: number;
  x: number;
  y: number;
  mine: boolean;
}

/** 座位表：依員工編號顯示自己的桌次與座號，圓桌示意圖標出自己的位置 */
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
            <div class="card-body items-center gap-3">
              <p class="text-xl font-black">先輸入員工編號</p>
              <p class="text-muted">輸入後就能看到你的桌次與座位。</p>
              <a class="btn btn-primary px-7" routerLink="/" routerDirection="root">回大門輸入</a>
            </div>
          </section>
        } @else if (failed()) {
          <div role="alert" class="alert alert-error alert-soft">名冊暫時無法載入，請稍後再試。</div>
        } @else if (identity.seat(); as s) {
          <section class="card card-border card-line bg-base-100 text-center" aria-live="polite">
            <div class="card-body items-center gap-1 py-5">
              <p class="text-[15px] font-bold text-muted">員工編號 {{ identity.empId() }}</p>
              <p class="text-[40px] leading-tight font-black text-primary">第 {{ s.table }} 桌</p>
              <p class="text-2xl font-black">{{ s.seat }} 號座位</p>
            </div>
          </section>

          <section class="card card-border card-line bg-base-100">
            <div class="card-body items-center gap-2 p-4">
              <svg viewBox="0 0 240 240" class="w-full max-w-72" role="img" [attr.aria-label]="'第 ' + s.table + ' 桌座位圖，你坐在 ' + s.seat + ' 號'">
                <circle cx="120" cy="120" r="58" class="fill-base-300 stroke-line" stroke-width="2" />
                <text x="120" y="112" text-anchor="middle" class="fill-muted text-[13px] font-bold">TABLE</text>
                <text x="120" y="145" text-anchor="middle" class="fill-base-content text-[38px] font-black">{{ s.table }}</text>
                @for (d of dots(); track d.n) {
                  <circle [attr.cx]="d.x" [attr.cy]="d.y" r="17" [class]="d.mine ? 'fill-primary stroke-gold-bright' : 'fill-base-100 stroke-line'" [attr.stroke-width]="d.mine ? 3 : 1.5" />
                  <text [attr.x]="d.x" [attr.y]="d.y + 5.5" text-anchor="middle" class="text-[15px] font-black" [class.fill-white]="d.mine" [class.fill-base-content]="!d.mine">{{ d.n }}</text>
                }
              </svg>
              <p class="text-sm text-muted">圓桌示意圖，圓點為座號，紅色是你的位置</p>
            </div>
          </section>
        } @else if (identity.roster()) {
          <div role="alert" class="alert alert-warning alert-soft">
            名冊裡找不到員工編號 {{ identity.empId() }}。
            <a class="font-bold underline" routerLink="/" routerDirection="root">回大門重新輸入</a>
          </div>
        } @else {
          <div class="flex justify-center py-10"><span class="loading loading-dots loading-lg text-secondary"></span></div>
        }
        <p class="fine-print">座位安排以現場指引為準</p>
      </main>
    </ion-content>
  `,
})
export class SeatsPage {
  protected readonly identity = inject(Identity);
  protected readonly failed = signal(false);

  protected readonly dots = computed<SeatDot[]>(() => {
    const seat = this.identity.seat();
    const total = this.identity.roster()?.doc.seatsPerTable ?? 10;
    if (!seat) return [];
    return Array.from({ length: total }, (_, i) => {
      const angle = (-90 + (360 / total) * i) * (Math.PI / 180);
      return { n: i + 1, x: 120 + 92 * Math.cos(angle), y: 120 + 92 * Math.sin(angle), mine: i + 1 === seat.seat };
    });
  });

  constructor() {
    if (this.identity.empId() && !this.identity.roster()) {
      this.identity.ensureRoster().catch(() => this.failed.set(true));
    }
  }
}
