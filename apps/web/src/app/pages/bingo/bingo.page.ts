import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonContent, IonHeader, IonRefresher, IonRefresherContent, IonRouterLinkWithHref } from '@ionic/angular';
import { columnLetter } from '@yearend/shared';
import { BingoSource } from '../../core/bingo-source';
import { cardFor } from '../../core/bingo-static';
import { Identity } from '../../core/identity';
import { taipeiTime } from '../../core/time';
import { environment } from '../../../environments/environment';
import { BingoCard, completedLines } from '../../shared/bingo-card';
import { PageHeader } from '../../shared/page-header';

/**
 * 賓果（靜態版）：卡片由員工編號決定，號碼分階段公布（bingo.json）。
 * 連成線之後由主持人當場核對（出示這個畫面），不是由網站判定得獎。
 */
@Component({
  selector: 'app-bingo-page',
  imports: [IonHeader, IonContent, IonRefresher, IonRefresherContent, RouterLink, IonRouterLinkWithHref, PageHeader, BingoCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-header class="ion-no-border">
      <app-page-header [title]="doc()?.title ?? '賓果大挑戰'" kicker="BINGO" art="assets/img/sheep-cloud-a.png" />
    </ion-header>

    <ion-content>
      <ion-refresher slot="fixed" (ionRefresh)="onPull($event)">
        <ion-refresher-content pullingText="下拉更新號碼" refreshingText="更新中…" />
      </ion-refresher>

      <main class="page-pad flex flex-col gap-3.5">
        @if (!identity.empId()) {
          <section class="card card-border card-line bg-base-100 text-center">
            <div class="card-body items-center gap-3">
              <img src="assets/img/signpost.png" alt="" class="h-24 w-auto" />
              <p class="text-xl font-black">先輸入員工編號</p>
              <p class="text-muted">輸入後就會拿到你的賓果卡。</p>
              <a class="btn btn-primary px-7" routerLink="/" routerDirection="root">回大門輸入</a>
            </div>
          </section>
        } @else {
          <section class="flex items-center justify-between gap-3">
            <div class="min-w-0">
              <p class="font-bold">
                @if (src.fetchedAt(); as t) {
                  最後更新 {{ time(t) }}
                } @else {
                  尚未取得號碼
                }
              </p>
              <p class="text-sm text-muted">
                @if (doc()?.updatedAt; as u) {
                  號碼發布 {{ publishedTime(u) }}・
                }
                下拉也可更新
              </p>
            </div>
            <button type="button" class="btn btn-outline btn-neutral shrink-0 bg-base-100 px-5 text-base" [disabled]="src.loading() || src.coolingDown()" (click)="src.refresh()">
              @if (src.loading()) {
                <span class="loading loading-spinner loading-sm"></span>
              }
              更新號碼
            </button>
          </section>

          @if (doc()?.demo) {
            <div role="note" class="alert alert-info alert-soft text-[15px]">目前是示範號碼，不是正式遊戲。</div>
          }
          @if (src.error()) {
            <div role="alert" class="alert alert-error alert-soft text-[15px]">
              {{ doc() ? '無法更新號碼，以下是上次取得的內容，可能不是最新。' : '無法載入號碼，請檢查網路後重試。' }}
            </div>
          }

          <app-bingo-card [card]="card()" [drawn]="drawn()" [recent]="src.recent()" />

          @if (lines() >= required()) {
            <section class="card bg-primary text-primary-content" aria-live="polite">
              <div class="card-body items-center gap-1 py-5 text-center">
                <p class="text-[34px] leading-tight font-black tracking-wider">BINGO！</p>
                <p class="font-bold">已連成 {{ lines() }} 條線</p>
                <p class="text-[15px]">請向主持人出示這個畫面領獎。員工編號：<span class="font-mono font-black">{{ identity.empId() }}</span></p>
              </div>
            </section>
          } @else {
            <p class="text-center font-bold">
              已連成 {{ lines() }} 條線・需要 {{ required() }} 條
            </p>
          }

          <section class="card card-border card-line bg-base-100">
            <div class="card-body gap-3 p-4">
              <p class="font-bold">已開出 {{ drawn().length }} 個號碼</p>
              @for (s of stages(); track s.id) {
                <div>
                  <p class="mb-1.5 text-sm font-bold text-muted">
                    {{ s.title }}
                    @if (s.at) {
                      ・{{ s.at }}
                    }
                  </p>
                  <div class="flex flex-wrap gap-1.5">
                    @for (n of s.numbers; track n) {
                      <span class="badge badge-lg font-black tabular-nums" [class.badge-primary]="onCard().has(n)" [class.bg-base-300]="!onCard().has(n)" [class.border-0]="!onCard().has(n)">{{ letter(n) }}{{ n }}</span>
                    } @empty {
                      <span class="text-muted">尚未開號</span>
                    }
                  </div>
                </div>
              } @empty {
                <p class="text-muted">尚未開號，各階段的號碼會在節目進行中公布。</p>
              }
              <p class="text-sm text-muted">紅色是你的卡上有的號碼</p>
            </div>
          </section>
        }
        <p class="fine-print">得獎結果以主持人現場核對為準</p>
      </main>
    </ion-content>
  `,
})
export class BingoPage {
  protected readonly identity = inject(Identity);
  protected readonly src = inject(BingoSource);

  protected readonly doc = this.src.doc;
  protected readonly drawn = this.src.drawn;
  protected readonly required = computed(() => this.doc()?.linesRequired ?? 1);
  protected readonly stages = computed(() => this.doc()?.stages.filter((s) => s.numbers.length) ?? []);
  protected readonly card = computed(() => {
    const id = this.identity.empId();
    return id ? cardFor(id, environment.cardSalt) : [];
  });
  protected readonly onCard = computed(() => new Set(this.card()));
  protected readonly lines = computed(() => completedLines(this.card(), new Set(this.drawn())).length);

  constructor() {
    if (this.identity.empId()) this.src.refreshIfStale();
  }

  protected letter(n: number): string {
    return columnLetter(n);
  }

  protected time(ms: number): string {
    return taipeiTime(ms, true);
  }

  protected publishedTime(iso: string): string {
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? taipeiTime(ms) : '';
  }

  protected async onPull(ev: Event): Promise<void> {
    await this.src.refresh();
    await (ev.target as unknown as { complete(): Promise<void> }).complete();
  }
}
