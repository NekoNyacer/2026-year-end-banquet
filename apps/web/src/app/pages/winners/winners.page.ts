import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  computed,
  signal,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import {
  IonContent,
  IonHeader,
  IonRefresher,
  IonRefresherContent,
} from "@ionic/angular";
import { readJson, writeJson } from "../../core/storage";
import { taipeiTime } from "../../core/time";
import {
  filterWinners,
  prizeOptions,
  type WinnersDoc,
} from "../../core/winners";
import { fetchPublishedWinners } from "../../core/winners-source";
import { PageHeader } from "../../shared/page-header";

interface Cached {
  doc: WinnersDoc;
  fetchedAt: number;
  demo: boolean;
}

const CACHE_KEY = "winners.v1";
const COOLDOWN_MS = 3000;
/** 進頁時若快取比這個舊（或沒有快取）才自動讀取一次，其餘靠使用者按「更新名單」 */
const AUTO_FETCH_IF_OLDER_MS = 60_000;

/**
 * 得獎名單（規格 §5.5）：手動更新、3 秒冷卻、localStorage 快取、三種錯誤情境、搜尋與獎項篩選。
 */
@Component({
  selector: "app-winners-page",
  imports: [
    IonHeader,
    IonContent,
    IonRefresher,
    IonRefresherContent,
    FormsModule,
    PageHeader,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-header class="ion-no-border">
      <app-page-header
        title="得獎名單"
        kicker="WINNERS"
        art="assets/img/ferris-wheel.png"
      />
    </ion-header>

    <ion-content>
      <ion-refresher slot="fixed" (ionRefresh)="onPull($event)">
        <ion-refresher-content
          pullingText="下拉更新名單"
          refreshingText="更新中…"
        />
      </ion-refresher>

      <main class="page-pad flex flex-col gap-3.5">
        <section class="flex items-center justify-between gap-3">
          <div class="min-w-0">
            <p class="font-bold">
              @if (cache(); as c) {
                最後更新 {{ time(c.fetchedAt, true) }}
              } @else {
                尚未取得名單
              }
            </p>
            <p class="text-sm text-muted">
              @if (cache()?.doc?.publishedAtMs; as p) {
                資料發布 {{ time(p) }}・
              }
              下拉也可更新
            </p>
          </div>
          <button
            type="button"
            class="btn btn-outline btn-neutral shrink-0 bg-base-100 px-5 text-base"
            [disabled]="loading() || coolingDown()"
            (click)="refresh()"
          >
            @if (loading()) {
              <span class="loading loading-spinner loading-sm"></span>
            }
            更新名單
          </button>
        </section>

        <div role="note" class="alert alert-info alert-soft text-[15px]">
          提醒：此為AI彙整資訊，若有出入敬請見諒。正式得獎資訊請以C_TEAM公告為準。
        </div>

        @if (error()) {
          <div
            role="alert"
            class="rounded-box border-[1.5px] border-error/60 bg-error/10 p-4"
          >
            <p class="text-lg font-black text-error">
              {{ cache() ? "無法更新名單" : "無法載入名單" }}
            </p>
            <p class="mt-1 text-[15px]">
              @if (cache(); as c) {
                請檢查網路連線。以下是
                {{ time(c.fetchedAt, true) }} 取得的名單，可能不是最新結果。
              } @else {
                請檢查網路連線後重試。
              }
            </p>
            <button
              type="button"
              class="btn btn-primary mt-3 px-7"
              [disabled]="loading() || coolingDown()"
              (click)="refresh()"
            >
              重試
            </button>
          </div>
        }

        @if (cache()) {
          <label class="input w-full bg-base-100">
            <svg
              viewBox="0 0 24 24"
              class="size-5 shrink-0 fill-none stroke-current stroke-2 opacity-60"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" stroke-linecap="round" />
            </svg>
            <input
              type="search"
              class="grow text-base"
              placeholder="搜尋姓名或員工編號"
              [ngModel]="query()"
              (ngModelChange)="query.set($event)"
              aria-label="搜尋姓名或員工編號"
            />
          </label>

          <div
            class="flex flex-wrap gap-2"
            role="group"
            aria-label="依獎項篩選"
          >
            @for (p of prizes(); track p) {
              <button
                type="button"
                class="btn btn-sm h-9 min-h-9 rounded-full px-4 text-[15px]"
                [class.btn-neutral]="prize() === p"
                [class.bg-base-100]="prize() !== p"
                [attr.aria-pressed]="prize() === p"
                (click)="prize.set(p)"
              >
                {{ p || "全部" }}
              </button>
            }
          </div>

          <section
            class="card card-border card-line bg-base-100 px-4 py-3"
            [class.opacity-60]="error()"
            aria-live="polite"
          >
            @for (b of batches(); track b.batchId; let first = $first) {
              <h2 class="text-sm font-bold text-muted" [class.mt-4]="!first">
                {{ b.title }}
                @if (b.publishedAtMs) {
                  ・{{ time(b.publishedAtMs) }} 發布
                }
              </h2>
              <ul>
                @for (r of b.rows; track $index; let i = $index) {
                  <li
                    class="flex items-center gap-3 py-2.5"
                    [class.border-t]="i > 0"
                    [class.border-line]="i > 0"
                  >
                    <span
                      class="badge shrink-0 border-0 font-bold"
                      [class.bg-gold-bright]="
                        r.prize === '頭獎' || r.prize === '特獎'
                      "
                      [class.bg-base-300]="
                        r.prize !== '頭獎' && r.prize !== '特獎'
                      "
                      >{{ r.prize }}</span
                    >
                    <span class="flex-1 truncate text-lg font-bold">{{
                      r.name
                    }}</span>
                    <span class="font-mono text-base tabular-nums text-muted">{{
                      r.empId
                    }}</span>
                  </li>
                }
              </ul>
            } @empty {
              <p class="py-6 text-center text-muted">
                {{
                  hasFilter()
                    ? "找不到符合的名字或員工編號"
                    : "目前尚未公布得獎名單"
                }}
              </p>
            }
          </section>
        } @else if (loading()) {
          <div class="flex justify-center py-10">
            <span class="loading loading-dots loading-lg text-secondary"></span>
          </div>
        }

        <p class="fine-print">中獎結果與領獎方式以現場公告為準</p>
      </main>
    </ion-content>
  `,
})
export class WinnersPage implements OnDestroy {
  protected readonly cache = signal<Cached | null>(readJson<Cached>(CACHE_KEY));
  protected readonly loading = signal(false);
  protected readonly error = signal(false);
  protected readonly coolingDown = signal(false);
  protected readonly query = signal("");
  protected readonly prize = signal("");
  private cooldownTimer: ReturnType<typeof setTimeout> | undefined;

  protected readonly prizes = computed(() => [
    "",
    ...prizeOptions(
      this.cache()?.doc ?? { version: 0, publishedAtMs: null, batches: [] },
    ),
  ]);
  protected readonly batches = computed(() => {
    const c = this.cache();
    return c ? filterWinners(c.doc, this.query(), this.prize()) : [];
  });
  protected readonly hasFilter = computed(
    () => this.query().trim() !== "" || this.prize() !== "",
  );

  constructor() {
    const c = this.cache();
    if (!c || Date.now() - c.fetchedAt > AUTO_FETCH_IF_OLDER_MS)
      void this.refresh();
  }

  protected time(ms: number, seconds = false): string {
    return taipeiTime(ms, seconds);
  }

  protected async refresh(): Promise<void> {
    if (this.loading() || this.coolingDown()) return;
    this.loading.set(true);
    try {
      const { doc, demo } = await fetchPublishedWinners();
      const next: Cached = { doc, demo, fetchedAt: Date.now() };
      this.cache.set(next);
      writeJson(CACHE_KEY, next);
      this.error.set(false);
    } catch {
      this.error.set(true);
    } finally {
      this.loading.set(false);
      this.coolingDown.set(true);
      this.cooldownTimer = setTimeout(
        () => this.coolingDown.set(false),
        COOLDOWN_MS,
      );
    }
  }

  protected async onPull(ev: Event): Promise<void> {
    await this.refresh();
    await (ev.target as unknown as { complete(): Promise<void> }).complete();
  }

  ngOnDestroy(): void {
    clearTimeout(this.cooldownTimer);
  }
}
