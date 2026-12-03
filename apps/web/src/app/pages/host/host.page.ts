import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnDestroy, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonContent } from '@ionic/angular';
import { BINGO_COLUMNS, BINGO_COL_SIZE, PROTOCOL_VERSION, columnLetter, type ClaimReason, type HostCmd } from '@yearend/shared';
import { GameClient, type ServerError } from '../../core/game-client';
import { readString, removeKey, writeString } from '../../core/storage';
import { Reel } from '../../shared/reel';

const TOKEN_KEY = 'host.adminToken';

const PHASE_TEXT = { idle: '未開放', waiting: '等待中', running: '進行中', ended: '已結束' } as const;
const STATUS_TEXT = { PENDING: '尚未開始', RUNNING: '進行中', CLOSED: '已結束' } as const;
const REASON_TEXT: Record<ClaimReason, string> = {
  NO_CARD: '沒有卡',
  NO_LINE: '未連線',
  COOLDOWN: '冷卻中',
  ROUND_FULL: '名額已滿',
  ALREADY_WON: '已得過獎',
  NOT_RUNNING: '非進行中',
};
const CLOSE_TEXT = { FULL: '名額已滿', HOST: '主持人結束', SESSION_END: '場次結束' } as const;

/** 賓果主持人控制台（規格 §5.9）。ADMIN_TOKEN 存 sessionStorage。 */
@Component({
  selector: 'app-host-page',
  imports: [IonContent, FormsModule, DatePipe, Reel],
  providers: [GameClient],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-content>
      <div class="mx-auto flex max-w-6xl flex-col gap-4 p-4 lg:p-6">
        <header class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <img src="assets/img/logo-sign.png" alt="" class="h-12 w-auto" />
            <h1 class="text-2xl font-black">賓果主持台</h1>
          </div>
          @if (view(); as v) {
            <div class="flex flex-wrap items-center gap-2">
              <span class="badge badge-lg font-bold" [class]="v.phase === 'running' ? 'badge-primary' : 'badge-neutral'">{{ phaseText[v.phase] }}</span>
              <span class="badge badge-lg border-0 bg-base-300 font-bold">在線 {{ v.onlineCount }}</span>
              <span class="badge badge-lg border-0 bg-base-300 font-bold">已註冊 {{ v.registeredCount }}</span>
              @if (client.conn() !== 'open') {
                <span class="badge badge-lg badge-warning font-bold">重新連線中…</span>
              }
              <button type="button" class="btn btn-sm btn-ghost" (click)="logout()">登出</button>
            </div>
          }
        </header>

        @if (!loggedIn()) {
          <form class="card card-border card-line mx-auto mt-10 w-full max-w-md bg-base-100" (ngSubmit)="login()">
            <div class="card-body gap-4">
              <h2 class="text-xl font-black">輸入 ADMIN_TOKEN</h2>
              <input class="input w-full font-mono" type="password" name="token" [(ngModel)]="tokenInput" autocomplete="off" required aria-label="ADMIN_TOKEN" />
              @if (loginError()) {
                <p role="alert" class="font-bold text-error">{{ loginError() }}</p>
              }
              <button type="submit" class="btn btn-neutral w-full" [disabled]="!tokenInput.trim()">登入</button>
              <p class="text-sm text-muted">Token 只存在此分頁（sessionStorage），關閉分頁即清除。</p>
            </div>
          </form>
        } @else if (!view()) {
          <div class="flex justify-center py-16"><span class="loading loading-dots loading-lg text-secondary"></span></div>
        } @else {
          @let v = view()!;
          <div class="grid gap-4 lg:grid-cols-[1.1fr_1fr]">
            <!-- 回合控制 -->
            <section class="card card-border card-line bg-base-100">
              <div class="card-body gap-3">
                <h2 class="card-title text-lg font-black">回合控制</h2>
                @if (v.round; as r) {
                  <div class="rounded-box bg-base-200 p-3">
                    <p class="text-lg font-black">第 {{ r.no }} 輪：{{ r.title }}</p>
                    <p class="text-sm text-muted">
                      {{ statusText[r.status] }}{{ r.paused ? '（暫停中）' : '' }}・獎項 {{ r.prize || '—' }}・名額 {{ r.winnersCount }}/{{ r.winnerLimit }}・連 {{ r.linesRequired }} 條線
                      @if (r.closedReason) {
                        ・{{ closeText[r.closedReason] }}
                      }
                    </p>
                  </div>
                }

                @if (v.phase === 'ended') {
                  <p class="font-bold text-muted">場次已結束。</p>
                } @else if (!v.round || v.round.status === 'CLOSED') {
                  <form class="grid grid-cols-2 gap-3" (ngSubmit)="createRound()">
                    <label class="col-span-2 flex flex-col gap-1">
                      <span class="text-sm font-bold">回合標題</span>
                      <input class="input w-full" name="title" [(ngModel)]="form.title" maxlength="40" required />
                    </label>
                    <label class="col-span-2 flex flex-col gap-1">
                      <span class="text-sm font-bold">獎項名稱</span>
                      <input class="input w-full" name="prize" [(ngModel)]="form.prize" maxlength="40" />
                    </label>
                    <label class="flex flex-col gap-1">
                      <span class="text-sm font-bold">得獎名額</span>
                      <input class="input w-full" type="number" name="winnerLimit" [(ngModel)]="form.winnerLimit" min="1" max="500" required />
                    </label>
                    <label class="flex flex-col gap-1">
                      <span class="text-sm font-bold">需連成幾條線</span>
                      <input class="input w-full" type="number" name="lines" [(ngModel)]="form.linesRequired" min="1" max="12" required />
                    </label>
                    <button type="submit" class="btn btn-neutral col-span-2" [disabled]="busy() || !form.title.trim()">建立回合</button>
                  </form>
                } @else if (v.round.status === 'PENDING') {
                  <div class="flex flex-wrap gap-2">
                    <button type="button" class="btn btn-primary btn-lg flex-1" [disabled]="busy()" (click)="cmd({ op: 'startRound' })">開始回合（發卡給 {{ v.registeredCount }} 人）</button>
                    <button type="button" class="btn btn-outline" [disabled]="busy()" (click)="confirmCmd({ op: 'closeRound' }, '確定取消這個尚未開始的回合？')">取消回合</button>
                  </div>
                } @else {
                  <div class="grid grid-cols-2 gap-2">
                    <button type="button" class="btn btn-primary btn-lg col-span-2" [disabled]="busy() || !!v.spin || v.round.paused" (click)="cmd({ op: 'spin' })">開始轉盤</button>
                    <button type="button" class="btn btn-outline" [disabled]="busy() || !v.spin" (click)="cmd({ op: 'forceStop' })">強制停止</button>
                    @if (v.round.paused) {
                      <button type="button" class="btn btn-accent" [disabled]="busy()" (click)="cmd({ op: 'resume' })">繼續</button>
                    } @else {
                      <button type="button" class="btn btn-outline" [disabled]="busy()" (click)="cmd({ op: 'pause' })">暫停</button>
                    }
                    <button type="button" class="btn btn-outline btn-error col-span-2" [disabled]="busy()" (click)="confirmCmd({ op: 'closeRound' }, '確定結束本回合？')">結束回合</button>
                  </div>
                }

                <div class="divider my-1"></div>
                <div class="flex flex-wrap gap-2">
                  <button type="button" class="btn btn-sm btn-outline" [disabled]="busy()" (click)="exportCsv()">匯出結果 CSV</button>
                  @if (v.phase !== 'ended') {
                    <button type="button" class="btn btn-sm btn-outline btn-error" [disabled]="busy()" (click)="confirmCmd({ op: 'endSession' }, '確定結束整個場次？結束後無法再建立回合。')">結束場次</button>
                  }
                </div>
              </div>
            </section>

            <!-- 轉盤 -->
            <section class="card card-border card-line bg-base-100">
              <div class="card-body gap-3">
                <h2 class="card-title text-lg font-black">轉盤</h2>
                <p class="font-bold" aria-live="polite">
                  @if (v.spin; as s) {
                    按停者：{{ s.stopperNickname ?? '（無，系統抽號）' }}・剩 {{ countdown() }} 秒
                  } @else if (client.lastDraw(); as d) {
                    最新：{{ letter(d.number) }} {{ d.number }}（{{ d.by === 'player' ? (d.stopperNickname ?? '玩家') + ' 按停' : '系統抽號' }}）
                  } @else {
                    尚未開號
                  }
                </p>
                <app-reel [spin]="client.spin()" [result]="client.lastDraw()" [idleNumber]="v.drawn.at(-1) ?? null" [itemHeight]="72" />
                <div class="grid grid-cols-[auto_repeat(15,minmax(0,1fr))] gap-0.5 text-center text-xs tabular-nums">
                  @for (col of columns; track col; let c = $index) {
                    <span class="font-black text-primary">{{ col }}</span>
                    @for (i of fifteen; track i) {
                      <span class="rounded py-0.5" [class.bg-primary]="drawnSet().has(c * 15 + i + 1)" [class.text-primary-content]="drawnSet().has(c * 15 + i + 1)" [class.bg-base-200]="!drawnSet().has(c * 15 + i + 1)">{{ c * 15 + i + 1 }}</span>
                    }
                  }
                </div>
                <p class="text-sm text-muted">已開 {{ v.drawn.length }} / 75</p>
              </div>
            </section>
          </div>

          <div class="grid gap-4 lg:grid-cols-2">
            <section class="card card-border card-line bg-base-100">
              <div class="card-body gap-2">
                <h2 class="card-title text-lg font-black">本輪得獎者（含驗證碼）</h2>
                <div class="overflow-x-auto">
                  <table class="table table-sm">
                    <thead><tr><th>名次</th><th>暱稱</th><th>桌號</th><th>驗證碼</th><th>時間</th></tr></thead>
                    <tbody>
                      @for (w of v.winners; track w.rank) {
                        <tr><td class="font-black">{{ w.rank }}</td><td>{{ w.nickname }}</td><td>{{ w.table ?? '' }}</td><td class="font-mono text-lg font-black">{{ w.code }}</td><td>{{ w.at | date: 'HH:mm:ss' }}</td></tr>
                      } @empty {
                        <tr><td colspan="5" class="text-center text-muted">尚無</td></tr>
                      }
                    </tbody>
                  </table>
                </div>
              </div>
            </section>

            <section class="card card-border card-line bg-base-100">
              <div class="card-body gap-2">
                <h2 class="card-title text-lg font-black">提交紀錄</h2>
                @if (v.flagged.length) {
                  <div role="alert" class="alert border-0 bg-warning/30 text-sm text-base-content">
                    多次無效提交：
                    @for (f of v.flagged; track f.playerId) {
                      <span class="font-bold">{{ f.nickname }}{{ f.table ? '（' + f.table + '）' : '' }}×{{ f.invalidClaims }}</span>
                    }
                  </div>
                }
                <div class="max-h-72 overflow-y-auto">
                  <table class="table table-xs">
                    <thead><tr><th>時間</th><th>暱稱</th><th>結果</th><th>線數</th></tr></thead>
                    <tbody>
                      @for (c of v.claims; track $index) {
                        <tr>
                          <td>{{ c.at | date: 'HH:mm:ss' }}</td>
                          <td>{{ c.nickname }}{{ c.table ? '（' + c.table + '）' : '' }}</td>
                          <td>
                            @if (c.ok) {
                              <span class="font-bold text-success">第 {{ c.rank }} 名</span>
                            } @else {
                              <span class="text-muted">{{ reasonText(c.reason) }}</span>
                            }
                          </td>
                          <td>{{ c.lines ?? '' }}</td>
                        </tr>
                      } @empty {
                        <tr><td colspan="4" class="text-center text-muted">尚無</td></tr>
                      }
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          </div>

          @if (v.rounds.length) {
            <section class="card card-border card-line bg-base-100">
              <div class="card-body gap-2">
                <h2 class="card-title text-lg font-black">所有回合</h2>
                <div class="overflow-x-auto">
                  <table class="table table-sm">
                    <thead><tr><th>輪</th><th>標題</th><th>獎項</th><th>狀態</th><th>開號</th><th>得獎者（驗證碼）</th></tr></thead>
                    <tbody>
                      @for (r of v.rounds; track r.id) {
                        <tr>
                          <td>{{ r.no }}</td>
                          <td>{{ r.title }}</td>
                          <td>{{ r.prize }}</td>
                          <td>{{ statusText[r.status] }}</td>
                          <td>{{ r.drawCount }}</td>
                          <td>
                            @for (w of r.winners; track w.rank) {
                              <span class="mr-2 whitespace-nowrap">{{ w.rank }}. {{ w.nickname }}（{{ w.code }}）</span>
                            }
                          </td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          }
        }
      </div>
    </ion-content>

    @if (toast(); as t) {
      <div class="toast toast-top toast-end z-[1000]">
        <div role="alert" class="alert font-bold" [class]="t.kind === 'error' ? 'alert-error' : 'alert-success'">{{ t.text }}</div>
      </div>
    }
  `,
})
export class HostPage implements OnDestroy {
  protected readonly client = inject(GameClient);
  protected readonly view = this.client.hostView;
  protected readonly phaseText = PHASE_TEXT;
  protected readonly statusText = STATUS_TEXT;
  protected readonly closeText = CLOSE_TEXT;
  protected readonly columns = BINGO_COLUMNS;
  protected readonly fifteen = Array.from({ length: BINGO_COL_SIZE }, (_, i) => i);

  protected tokenInput = '';
  protected form = { title: '', prize: '', winnerLimit: 3, linesRequired: 1 };
  protected readonly loggedIn = signal(false);
  protected readonly loginError = signal('');
  protected readonly busy = signal(false);
  protected readonly toast = signal<{ text: string; kind: 'error' | 'ok' } | null>(null);
  private readonly tick = signal(0);
  private readonly ticker = setInterval(() => this.tick.update((x) => x + 1), 250);
  private toastTimer: ReturnType<typeof setTimeout> | undefined;

  protected readonly drawnSet = computed(() => new Set(this.view()?.drawn ?? []));
  protected readonly countdown = computed(() => {
    this.tick();
    const s = this.client.spin();
    if (!s) return 0;
    return Math.max(0, Math.ceil((s.info.deadlineInMs - (performance.now() - s.receivedAt)) / 1000));
  });

  constructor() {
    effect(() => {
      const f = this.client.fatal();
      if (!f) return;
      untracked(() => {
        removeKey(TOKEN_KEY, 'session');
        this.loggedIn.set(false);
        this.loginError.set(f.code === 'LOCKED' ? '錯誤次數過多，此連線已被封鎖。請重新整理頁面後再試。' : f.message || 'ADMIN_TOKEN 不正確');
      });
    });
    const saved = readString(TOKEN_KEY, 'session');
    if (saved) this.connect(saved);
  }

  ngOnDestroy(): void {
    clearInterval(this.ticker);
    clearTimeout(this.toastTimer);
  }

  protected letter(n: number): string {
    return columnLetter(n);
  }

  protected reasonText(r?: ClaimReason): string {
    return r ? REASON_TEXT[r] : '';
  }

  protected login(): void {
    const t = this.tokenInput.trim();
    if (!t) return;
    writeString(TOKEN_KEY, t, 'session');
    this.tokenInput = '';
    this.loginError.set('');
    this.connect(t);
  }

  protected logout(): void {
    removeKey(TOKEN_KEY, 'session');
    this.client.stop();
    this.client.view.set(null);
    this.loggedIn.set(false);
  }

  private connect(adminToken: string): void {
    this.loggedIn.set(true);
    this.client.start(() => ({ t: 'hello', v: PROTOCOL_VERSION, role: 'host', adminToken }));
  }

  protected createRound(): void {
    const f = this.form;
    void this.cmd({
      op: 'createRound',
      title: f.title.trim(),
      ...(f.prize.trim() ? { prize: f.prize.trim() } : {}),
      winnerLimit: Number(f.winnerLimit),
      linesRequired: Number(f.linesRequired),
    }).then((ok) => {
      if (ok) this.form = { ...this.form, title: '', prize: '' };
    });
  }

  protected confirmCmd(cmd: HostCmd, question: string): void {
    if (globalThis.confirm(question)) void this.cmd(cmd);
  }

  protected async cmd(cmd: HostCmd): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    try {
      const res = await this.client.request((reqId) => ({ t: 'host', reqId, cmd }));
      if (res.t === 'hostResult' && !res.ok) {
        this.showToast(res.error ?? '操作失敗', 'error');
        return false;
      }
      return true;
    } catch (e) {
      this.showToast((e as ServerError).message ?? '操作失敗', 'error');
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  protected async exportCsv(): Promise<void> {
    this.busy.set(true);
    try {
      const res = await this.client.request((reqId) => ({ t: 'host', reqId, cmd: { op: 'exportResults' } }));
      if (res.t !== 'hostResult' || !res.ok || res.csv === undefined) {
        this.showToast(res.t === 'hostResult' ? (res.error ?? '匯出失敗') : '匯出失敗', 'error');
        return;
      }
      const blob = new Blob(['﻿', res.csv], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `bingo-results-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      this.showToast('已下載結果 CSV', 'ok');
    } catch (e) {
      this.showToast((e as ServerError).message ?? '匯出失敗', 'error');
    } finally {
      this.busy.set(false);
    }
  }

  private showToast(text: string, kind: 'error' | 'ok'): void {
    this.toast.set({ text, kind });
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toast.set(null), 3500);
  }
}
