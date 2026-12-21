import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  computed,
  linkedSignal,
  signal,
} from "@angular/core";
import { FormsModule } from "@angular/forms";
import {
  IonContent,
  IonHeader,
  IonRefresher,
  IonRefresherContent,
  IonSelect,
  IonSelectOption,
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
const PAGE_SIZE = 20;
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
    IonSelect,
    IonSelectOption,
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
          此為AI彙整資訊，若有出入敬請見諒。正式得獎資訊請以C_TEAM公告為準。
        </div>

        @if (error()) {
          <div role="alert" class="alert alert-error alert-soft grid-cols-1 items-start">
            <div>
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
          @if (prizes().length) {
            <ion-select
              class="input w-full cursor-pointer bg-base-100 text-base [&::part(label)]:text-muted"
              label="獎項類型"
              justify="space-between"
              cancelText="取消"
              okText="確定"
              [value]="prize()"
              (ionChange)="prize.set($event.detail.value)"
            >
              @for (p of prizes(); track p) {
                <ion-select-option [value]="p">{{ p }}</ion-select-option>
              }
            </ion-select>
          }

          <section
            class="card card-border card-line bg-base-100 px-4 py-3"
            [class.opacity-60]="error()"
            aria-live="polite"
          >
            @if (pageRows().length) {
              <ul>
                @for (r of pageRows(); track $index; let i = $index) {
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
            } @else {
              <p class="py-6 text-center text-muted">
                {{
                  hasFilter()
                    ? "找不到符合的名字或員工編號"
                    : "目前尚未公布得獎名單"
                }}
              </p>
            }
          </section>

          @if (pageCount() > 1) {
            <nav
              class="flex flex-wrap items-center justify-center gap-2 sm:gap-3"
              aria-label="得獎名單分頁"
            >
              <button
                type="button"
                class="btn btn-outline btn-neutral bg-base-100 px-3 text-base sm:px-5"
                [disabled]="page() === 1"
                (click)="page.set(page() - 1)"
              >
                上一頁
              </button>
              <span class="whitespace-nowrap text-sm tabular-nums text-muted" aria-live="polite">
                第 {{ page() }} 頁，共 {{ pageCount() }} 頁
              </span>
              <button
                type="button"
                class="btn btn-outline btn-neutral bg-base-100 px-3 text-base sm:px-5"
                [disabled]="page() === pageCount()"
                (click)="page.set(page() + 1)"
              >
                下一頁
              </button>
            </nav>
          }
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
  private cooldownTimer: ReturnType<typeof setTimeout> | undefined;

  protected readonly prizes = computed(() => {
    const doc = this.cache()?.doc;
    return doc ? prizeOptions(doc) : [];
  });
  protected readonly prize = linkedSignal<string[], string>({
    source: this.prizes,
    computation: (prizes, previous) =>
      previous && prizes.includes(previous.value) ? previous.value : (prizes[0] ?? ""),
  });
  private readonly rows = computed(() => {
    const c = this.cache();
    const prize = this.prize();
    return c && prize
      ? filterWinners(c.doc, this.query(), prize).flatMap((batch) => batch.rows)
      : [];
  });
  protected readonly page = linkedSignal({
    source: this.rows,
    computation: () => 1,
  });
  protected readonly pageCount = computed(() =>
    Math.ceil(this.rows().length / PAGE_SIZE),
  );
  protected readonly pageRows = computed(() => {
    const start = (this.page() - 1) * PAGE_SIZE;
    return this.rows().slice(start, start + PAGE_SIZE);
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
