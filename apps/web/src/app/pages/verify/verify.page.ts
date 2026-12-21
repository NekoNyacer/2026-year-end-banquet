import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonContent, IonHeader } from '@ionic/angular';
import { environment } from '../../../environments/environment';
import { BingoSource } from '../../core/bingo-source';
import { cardFor } from '../../core/bingo-static';
import { Identity } from '../../core/identity';
import { isValidEmpId, lookupSeat, normalizeEmpId } from '../../core/roster';
import { BingoCard, completedLines } from '../../shared/bingo-card';
import { PageHeader } from '../../shared/page-header';

/**
 * 賓果核對（主持人用，沒有放在導覽列）：輸入員工編號，重算那張卡並對照已開號碼。
 * 卡片只由員工編號決定，所以主持人手機上算出的結果和參賽者畫面一定一致。
 */
@Component({
  selector: 'app-verify-page',
  imports: [IonHeader, IonContent, FormsModule, PageHeader, BingoCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-header class="ion-no-border">
      <app-page-header title="賓果核對" kicker="HOST" art="assets/img/signpost.png" />
    </ion-header>

    <ion-content>
      <main class="page-pad flex flex-col gap-3.5">
        <form class="flex gap-2" (ngSubmit)="check()">
          <input
            class="input flex-1 text-lg"
            name="empId"
            [ngModel]="query()"
            (ngModelChange)="query.set($event)"
            autocomplete="off"
            inputmode="numeric"
            spellcheck="false"
            placeholder="8 碼員工編號"
            aria-label="員工編號"
          />
          <button type="submit" class="btn btn-primary px-6 text-base" [disabled]="busy() || !query().trim()">核對</button>
        </form>

        <div class="flex items-center justify-between text-sm text-muted">
          <span>已開 {{ src.drawn().length }} 個號碼・需 {{ required() }} 條線</span>
          <button type="button" class="btn btn-ghost btn-sm" [disabled]="src.loading() || src.coolingDown()" (click)="src.refresh()">重新讀取號碼</button>
        </div>

        @switch (state()) {
          @case ('invalid') {
            <div role="alert" class="alert alert-warning alert-soft">請輸入 8 碼數字員工編號。</div>
          }
          @case ('notfound') {
            <div role="alert" class="alert alert-warning alert-soft">名冊裡沒有這個員工編號。</div>
          }
          @case ('network') {
            <div role="alert" class="alert alert-error alert-soft">名冊載入失敗，請檢查網路。</div>
          }
          @case ('ok') {
            <section class="card card-border card-line bg-base-100">
              <div class="card-body gap-1 p-4">
                <p class="text-lg font-black">{{ checked() }}</p>
                @if (seatText(); as s) {
                  <p class="text-sm text-muted">{{ s }}</p>
                }
              </div>
            </section>
            <app-bingo-card [card]="card()" [drawn]="src.drawn()" [recent]="src.recent()" />
            <p class="rounded-box px-4 py-3 text-center text-lg font-black" [class.bg-primary]="pass()" [class.text-primary-content]="pass()" [class.bg-base-300]="!pass()">
              {{ pass() ? '符合：已連成 ' + lines() + ' 條線' : '尚未達標：目前 ' + lines() + ' 條線' }}
            </p>
          }
        }
      </main>
    </ion-content>
  `,
})
export class VerifyPage {
  protected readonly identity = inject(Identity);
  protected readonly src = inject(BingoSource);

  protected readonly query = signal('');
  protected readonly busy = signal(false);
  protected readonly checked = signal('');
  protected readonly state = signal<'idle' | 'ok' | 'invalid' | 'notfound' | 'network'>('idle');

  protected readonly card = computed(() => (this.checked() ? cardFor(this.checked(), environment.cardSalt) : []));
  protected readonly lines = computed(() => completedLines(this.card(), new Set(this.src.drawn())).length);
  protected readonly required = computed(() => this.src.doc()?.linesRequired ?? 1);
  protected readonly pass = computed(() => this.lines() >= this.required());
  protected readonly seatText = computed(() => {
    const r = this.identity.roster();
    const s = r && this.checked() ? lookupSeat(r, this.checked()) : null;
    return s ? `第 ${s.table} 桌` : '';
  });

  constructor() {
    this.src.refreshIfStale(0);
  }

  protected async check(): Promise<void> {
    const id = normalizeEmpId(this.query());
    if (!isValidEmpId(id)) {
      this.state.set('invalid');
      return;
    }
    this.busy.set(true);
    try {
      const roster = await this.identity.ensureRoster();
      if (lookupSeat(roster, id)) {
        this.checked.set(id);
        this.state.set('ok');
        // 核對前順手抓最新號碼（冷卻中就沿用目前的）
        void this.src.refresh();
      } else {
        this.state.set('notfound');
      }
    } catch {
      this.state.set('network');
    } finally {
      this.busy.set(false);
    }
  }
}
