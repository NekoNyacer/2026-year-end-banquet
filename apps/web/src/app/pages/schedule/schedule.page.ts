import { ChangeDetectionStrategy, Component, OnDestroy, computed, signal } from '@angular/core';
import { IonContent, IonHeader } from '@ionic/angular';
import { environment } from '../../../environments/environment';
import { loadContent, type ScheduleDoc } from '../../core/content';
import { scheduleState, sortByTime, taipeiDateString, taipeiTime } from '../../core/time';
import { PageHeader } from '../../shared/page-header';

/** 節目表（規格 §5.4）：依時間排序、標示進行中、顯示 note 與 updatedAt */
@Component({
  selector: 'app-schedule-page',
  imports: [IonHeader, IonContent, PageHeader],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-header class="ion-no-border">
      <app-page-header title="節目表" kicker="SCHEDULE" art="assets/img/carousel.png"/>
    </ion-header>

    <ion-content>
      <main class="page-pad flex flex-col gap-3.5">
        @if (error()) {
          <div role="alert" class="alert alert-error alert-soft">節目表暫時無法載入，請稍後再試。</div>
        } @else if (doc(); as d) {
          @if (d.note) {
            <p class="rounded-box bg-base-300 px-3.5 py-3 text-[15px] font-medium">{{ d.note }}</p>
          }
          <ol class="card card-border card-line bg-base-100 px-4 py-1">
            @for (it of items(); track $index; let i = $index) {
              <li class="flex gap-4 py-3.5" [class.border-t]="i > 0" [class.border-line]="i > 0">
                <span class="w-14 shrink-0 text-lg font-black" [class.text-primary]="i === current()">{{ it.time }}</span>
                <span class="flex-1">
                  <span class="block text-lg font-bold">{{ it.title }}</span>
                  @if (it.desc) {
                    <span class="block text-[15px] text-muted">{{ it.desc }}</span>
                  }
                </span>
                @if (i === current()) {
                  <span class="badge badge-primary shrink-0 font-bold">進行中</span>
                }
              </li>
            }
          </ol>
          @if (updated()) {
            <p class="fine-print">資料更新：{{ updated() }}</p>
          }
        } @else {
          <div class="flex justify-center py-10"><span class="loading loading-dots loading-lg text-secondary"></span></div>
        }
      </main>
    </ion-content>
  `,
})
export class SchedulePage implements OnDestroy {
  protected readonly doc = signal<ScheduleDoc | null>(null);
  protected readonly error = signal(false);
  private readonly clock = signal(Date.now());
  private readonly timer = setInterval(() => this.clock.set(Date.now()), 30_000);

  protected readonly items = computed(() => sortByTime(this.doc()?.items ?? []));
  protected readonly current = computed(() => {
    const st = scheduleState(this.items(), environment.event.date, this.clock());
    return st.status === 'live' ? st.current : -1;
  });
  protected readonly updated = computed(() => {
    const u = this.doc()?.updatedAt;
    const ms = u ? Date.parse(u) : NaN;
    return Number.isFinite(ms) ? `${taipeiDateString(ms)} ${taipeiTime(ms)}` : '';
  });

  constructor() {
    loadContent<ScheduleDoc>('schedule')
      .then((d) => this.doc.set(d))
      .catch(() => this.error.set(true));
  }

  ngOnDestroy(): void {
    clearInterval(this.timer);
  }
}
