import { ChangeDetectionStrategy, Component, OnDestroy, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { IonContent, IonFooter, IonHeader } from '@ionic/angular';
import { NICKNAME_MAX, PROTOCOL_VERSION, TABLE_MAX, columnLetter, type ClaimReason, type ClientMsg } from '@yearend/shared';
import { GameClient, type ServerError } from '../../core/game-client';
import { readString, removeKey, writeString } from '../../core/storage';
import { BingoCard, completedLines } from '../../shared/bingo-card';
import { PageHeader } from '../../shared/page-header';
import { Reel, type ReelStop } from '../../shared/reel';

const TOKEN_KEY = 'bingo.token';
const OFFLINE_PAUSE_MS = 30_000;
const RESULT_SHOW_MS = 3500;

const CLAIM_TEXT: Record<ClaimReason, string> = {
  NO_LINE: '還沒連成線喔，再等等！',
  COOLDOWN: '剛剛提交過，請稍候再試',
  NO_CARD: '本回合你沒有卡片，下一回合開始時會自動發卡',
  ROUND_FULL: '本回合得獎名額已滿',
  ALREADY_WON: '你已經得過獎了，把機會留給其他人吧！',
  NOT_RUNNING: '目前沒有進行中的回合',
};

type Screen = 'join' | 'connecting' | 'idle' | 'waiting' | 'running' | 'ended';

/** 賓果玩家頁（規格 §5.9） */
@Component({
  selector: 'app-bingo-page',
  imports: [IonHeader, IonContent, IonFooter, FormsModule, NgTemplateOutlet, PageHeader, BingoCard, Reel],
  providers: [GameClient],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-header class="ion-no-border">
      <app-page-header title="賓果大挑戰" kicker="設施 5・互動廣場" art="assets/img/sheep-cloud-a.png" />
      @if (banner(); as b) {
        <div role="status" class="flex items-center gap-2 px-5 py-2.5 text-[15px] font-bold" [class]="b.paused ? 'bg-error text-error-content' : 'bg-warning text-warning-content'">
          <span class="loading loading-spinner loading-sm"></span>{{ b.text }}
        </div>
      }
    </ion-header>

    <ion-content>
      <main class="page-pad flex flex-col gap-4">
        @switch (screen()) {
          @case ('join') {
            <form class="card card-border card-line bg-base-100" (ngSubmit)="join()">
              <div class="card-body gap-4">
                <h2 class="text-2xl font-black">加入賓果遊戲</h2>
                <label class="flex flex-col gap-1.5">
                  <span class="font-bold">暱稱（必填，{{ nickMax }} 字內）</span>
                  <input class="input w-full text-lg" name="nickname" [(ngModel)]="nickname" [maxlength]="nickMax" required autocomplete="nickname" placeholder="大螢幕上會顯示這個名字" />
                </label>
                <label class="flex flex-col gap-1.5">
                  <span class="font-bold">桌號（選填）</span>
                  <input class="input w-full text-lg" name="table" [(ngModel)]="table" [maxlength]="tableMax" inputmode="numeric" placeholder="例如 12" />
                </label>
                <p class="text-sm text-muted">請勿填寫員工編號或其他個人資料。得獎時以畫面上的 4 碼驗證碼領獎。</p>
                @if (joinError()) {
                  <p role="alert" class="font-bold text-error">{{ joinError() }}</p>
                }
                <button type="submit" class="btn btn-primary btn-lg w-full text-lg" [disabled]="!nickname.trim() || joining()">
                  @if (joining()) {
                    <span class="loading loading-spinner"></span>
                  }
                  加入遊戲
                </button>
              </div>
            </form>
          }
          @case ('connecting') {
            <div class="flex flex-col items-center gap-3 py-16 text-muted">
              <span class="loading loading-dots loading-lg text-secondary"></span>
              正在連線到遊戲…
            </div>
          }
          @case ('idle') {
            <section class="card card-border card-line bg-base-100 text-center">
              <div class="card-body items-center">
                <img src="assets/img/signpost.png" alt="" class="h-28 w-auto" />
                <p class="text-xl font-black">等待主持人開始</p>
                <p class="text-muted">遊戲開始時，卡片會自動出現在這裡。</p>
              </div>
            </section>
          }
          @case ('waiting') {
            <section class="card card-border card-line bg-base-100 text-center">
              <div class="card-body items-center">
                <img src="assets/img/sheep-cloud-c.png" alt="" class="h-24 w-auto" />
                @if (view()?.round; as r) {
                  @if (r.status === 'PENDING') {
                    <p class="text-xl font-black">{{ r.title }} 即將開始</p>
                    @if (r.prize) {
                      <p class="text-muted">獎項：{{ r.prize }}</p>
                    }
                  } @else {
                    <p class="text-xl font-black">{{ r.title }} 已結束</p>
                    <p class="text-muted">等待主持人開始下一輪</p>
                  }
                }
              </div>
            </section>
            @if (view()?.winners?.length) {
              <ng-container *ngTemplateOutlet="winnersTpl" />
            }
          }
          @case ('ended') {
            <section class="card card-border card-line bg-base-100 text-center">
              <div class="card-body items-center">
                <p class="text-xl font-black">本場遊戲已結束</p>
                <p class="text-muted">感謝參與！中獎結果與領獎方式以現場公告為準。</p>
              </div>
            </section>
          }
          @case ('running') {
            @if (view(); as v) {
              <section class="flex items-center justify-between gap-2">
                <div class="min-w-0">
                  <p class="truncate text-lg font-black">{{ v.round?.title }}</p>
                  <p class="text-sm text-muted">
                    @if (v.round?.prize) {
                      {{ v.round?.prize }}・
                    }
                    名額 {{ v.round?.winnersCount }}/{{ v.round?.winnerLimit }}・連 {{ v.round?.linesRequired }} 條線
                  </p>
                </div>
                @if (v.round?.paused) {
                  <span class="badge badge-warning shrink-0 font-bold">暫停中</span>
                }
              </section>

              @if (showInlineReel()) {
                <section class="card card-border card-line bg-base-100" aria-live="polite">
                  <div class="card-body gap-2 p-4">
                    <p class="text-center font-bold">
                      @if (resultText(); as t) {
                        {{ t }}
                      } @else if (client.spin()?.info?.stopperNickname; as nick) {
                        「{{ nick }}」正在按停…（{{ countdown() }} 秒）
                      } @else {
                        系統抽號中…
                      }
                    </p>
                    <app-reel [spin]="client.spin()" [result]="client.lastDraw()" [itemHeight]="64" />
                  </div>
                </section>
              }

              @if (v.card) {
                <app-bingo-card [card]="v.card" [drawn]="v.drawn" [lastNumber]="lastNumber()" />
                <p class="text-center font-bold" [class.text-primary]="lines() >= (v.round?.linesRequired ?? 1)">
                  已連成 {{ lines() }} 條線
                  @if (lines() >= (v.round?.linesRequired ?? 1)) {
                    ・快按「賓果！」
                  }
                </p>
              } @else {
                <div role="note" class="alert alert-info alert-soft">本回合開始後才加入，先觀戰；下一回合開始時會自動發卡給你。</div>
              }

              <section class="card card-border card-line bg-base-100">
                <div class="card-body gap-2 p-4">
                  <p class="font-bold">已開出 {{ v.drawn.length }} 個號碼</p>
                  <div class="flex flex-wrap gap-1.5">
                    @for (n of recent(); track n; let first = $first) {
                      <span class="badge badge-lg font-black tabular-nums" [class.badge-primary]="first" [class.bg-base-300]="!first" [class.border-0]="!first">{{ letter(n) }}{{ n }}</span>
                    } @empty {
                      <span class="text-muted">尚未開號</span>
                    }
                  </div>
                </div>
              </section>

              @if (v.winners.length) {
                <ng-container *ngTemplateOutlet="winnersTpl" />
              }
            }
          }
        }

        @if (me(); as m) {
          <p class="fine-print">我是 {{ m.nickname }}{{ m.table ? '（桌號 ' + m.table + '）' : '' }}</p>
        }

        <ng-template #winnersTpl>
          <section class="card card-border card-line bg-base-100">
            <div class="card-body gap-1 p-4">
              <p class="font-bold">本輪得獎者</p>
              <ol>
                @for (w of view()?.winners; track w.rank) {
                  <li class="flex gap-3 py-1"><span class="w-14 font-black text-primary">第 {{ w.rank }} 名</span>{{ w.nickname }}{{ w.table ? '（' + w.table + ' 桌）' : '' }}</li>
                }
              </ol>
            </div>
          </section>
        </ng-template>
      </main>
    </ion-content>

    <ion-footer class="ion-no-border">
      @if (screen() === 'running' && view()?.card) {
        <div class="bg-base-200 px-5 pt-2 pb-3">
          <button
            type="button"
            class="btn btn-primary h-16 w-full rounded-full text-2xl font-black tracking-widest shadow-lg"
            [disabled]="claiming() || cooldownLeft() > 0 || !!view()?.round?.paused"
            (click)="claim()"
          >
            @if (claiming()) {
              <span class="loading loading-spinner"></span>
            } @else if (cooldownLeft() > 0) {
              冷卻中 {{ cooldownLeft() }} 秒
            } @else {
              賓果！
            }
          </button>
        </div>
      }
    </ion-footer>

    @if (stopperOpen()) {
      <div class="modal modal-open modal-bottom sm:modal-middle" role="dialog" aria-modal="true" aria-labelledby="stopper-title">
        <div class="modal-box bg-base-200 pb-[calc(env(safe-area-inset-bottom,0px)+20px)]">
          <h2 id="stopper-title" class="text-center text-3xl font-black text-primary">輪到你按停！</h2>
          <p class="mt-1 text-center text-muted" aria-live="polite">
            @if (resultText(); as t) {
              {{ t }}
            } @else if (pressed()) {
              已送出，等待開號…
            } @else {
              看準想要的號碼，在它經過指針時按下（{{ countdown() }} 秒）
            }
          </p>
          <div class="mt-4" (pointerdown)="pressStop($event)">
            <app-reel #stopReel [spin]="client.spin()" [result]="client.lastDraw()" [itemHeight]="96" (stopped)="sendStop($event)" />
          </div>
          <button
            type="button"
            class="btn btn-primary mt-5 h-20 w-full rounded-full text-3xl font-black tracking-[0.3em]"
            [disabled]="pressed()"
            (pointerdown)="pressStop($event)"
            (keydown.enter)="pressStop($event)"
            (keydown.space)="pressStop($event)"
          >
            停！
          </button>
        </div>
      </div>
    }

    @if (win(); as w) {
      <div class="modal modal-open" role="dialog" aria-modal="true" aria-labelledby="win-title">
        <div class="modal-box text-center">
          <img src="assets/img/ferris-wheel.png" alt="" class="mx-auto h-24 w-auto" />
          <h2 id="win-title" class="mt-2 text-3xl font-black text-primary">恭喜賓果！</h2>
          <p class="mt-1 text-xl font-bold">第 {{ w.rank }} 名</p>
          <p class="mt-4 text-muted">領獎驗證碼</p>
          <p class="font-mono text-6xl font-black tracking-[0.2em] tabular-nums">{{ w.code }}</p>
          <p class="mt-3 text-sm text-muted">請向工作人員出示此畫面。關閉後可在本頁下方「我的得獎」再次查看。</p>
          <div class="modal-action justify-center">
            <button type="button" class="btn btn-neutral px-10" (click)="win.set(null)">好</button>
          </div>
        </div>
      </div>
    }

    @if (myWin(); as mw) {
      @if (!win()) {
        <button type="button" class="btn btn-accent fixed right-4 bottom-40 z-50 rounded-full shadow-lg" (click)="win.set(mw)">我的得獎・{{ mw.code }}</button>
      }
    }

    @if (toast(); as t) {
      <div class="toast toast-top toast-center z-[1000] mt-[calc(env(safe-area-inset-top,0px)+8px)]">
        <div role="alert" class="alert font-bold" [class]="t.kind === 'error' ? 'alert-error' : 'alert-info'">{{ t.text }}</div>
      </div>
    }
  `,
})
export class BingoPage implements OnDestroy {
  protected readonly client = inject(GameClient);
  protected readonly nickMax = NICKNAME_MAX;
  protected readonly tableMax = TABLE_MAX;

  protected nickname = '';
  protected table = '';
  protected readonly needJoin = signal(readString(TOKEN_KEY) === null);
  protected readonly joining = signal(false);
  protected readonly joinError = signal('');
  protected readonly claiming = signal(false);
  protected readonly cooldownUntil = signal(0);
  protected readonly pressed = signal(false);
  protected readonly win = signal<{ rank: number; code: string } | null>(null);
  protected readonly toast = signal<{ text: string; kind: 'error' | 'info' } | null>(null);
  private readonly tick = signal(Date.now());
  private readonly ticker = setInterval(() => this.tick.set(Date.now()), 250);
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly stopReel = viewChild<Reel>('stopReel');

  protected readonly view = this.client.playerView;
  protected readonly me = computed(() => this.view()?.me ?? null);
  protected readonly myWin = computed(() => this.view()?.me.win ?? null);

  protected readonly screen = computed<Screen>(() => {
    if (this.needJoin()) return 'join';
    const v = this.view();
    if (!v) return 'connecting';
    return v.phase === 'running' ? 'running' : v.phase;
  });

  protected readonly banner = computed(() => {
    const since = this.client.offlineSince();
    if (since === null || this.needJoin()) return null;
    const paused = this.tick() - since > OFFLINE_PAUSE_MS;
    return {
      paused,
      text: paused ? '遊戲暫停：連線中斷超過 30 秒，正在背景重新連線。其他功能不受影響。' : '連線中斷，正在重新連線…',
    };
  });

  /** 目前轉盤的開號結果（同一個 spinId） */
  private readonly resultForSpin = computed(() => {
    const s = this.client.spin();
    const d = this.client.lastDraw();
    return s && d && d.spinId === s.info.spinId ? d : null;
  });
  protected readonly resultText = computed(() => {
    const d = this.resultForSpin();
    if (!d) return '';
    const who = d.by === 'system' ? '系統抽出' : d.stopperNickname ? `「${d.stopperNickname}」停在` : '停在';
    return `${who} ${columnLetter(d.number)} ${d.number}！`;
  });
  /** 轉動中，或開號後幾秒內仍顯示轉盤 */
  protected readonly showInlineReel = computed(() => {
    const s = this.client.spin();
    if (!s) return false;
    const d = this.resultForSpin();
    if (!d) return Boolean(this.view()?.spin);
    this.tick(); // 每 250ms 重新評估，讓結果顯示幾秒後收起
    return performance.now() - d.receivedAt < RESULT_SHOW_MS;
  });
  protected readonly stopperOpen = computed(() => {
    const s = this.client.spin();
    if (!s?.youAreStopper) return false;
    const d = this.resultForSpin();
    if (!d) return true;
    this.tick();
    return performance.now() - d.receivedAt < RESULT_SHOW_MS;
  });
  protected readonly countdown = computed(() => {
    this.tick();
    const s = this.client.spin();
    if (!s) return 0;
    return Math.max(0, Math.ceil((s.info.deadlineInMs - (performance.now() - s.receivedAt)) / 1000));
  });
  protected readonly cooldownLeft = computed(() => Math.max(0, Math.ceil((this.cooldownUntil() - this.tick()) / 1000)));
  protected readonly recent = computed(() => (this.view()?.drawn ?? []).slice(-8).reverse());
  protected readonly lastNumber = computed(() => this.view()?.drawn.at(-1) ?? null);
  protected readonly lines = computed(() => {
    const v = this.view();
    return v?.card ? completedLines(v.card, new Set(v.drawn)).length : 0;
  });

  constructor() {
    this.client.onWelcome = (token) => {
      writeString(TOKEN_KEY, token);
      this.needJoin.set(false);
      this.joining.set(false);
      this.joinError.set('');
    };
    this.client.onAuthError = (err) => this.onAuthError(err);

    // 被選為按停者：震動提示（瀏覽器支援時）
    effect(() => {
      const s = this.client.spin();
      if (s?.youAreStopper) {
        untracked(() => {
          this.pressed.set(false);
          try {
            navigator.vibrate?.([120, 60, 120]);
          } catch {
            /* 不支援就略過 */
          }
        });
      }
    });
    // 伺服器回報的冷卻時間
    effect(() => {
      const ms = this.view()?.me.cooldownMs ?? 0;
      if (ms > 0) untracked(() => this.cooldownUntil.set(Date.now() + ms));
    });

    if (!this.needJoin()) this.connect();
  }

  ngOnDestroy(): void {
    clearInterval(this.ticker);
    clearTimeout(this.toastTimer);
  }

  protected letter(n: number): string {
    return columnLetter(n);
  }

  protected join(): void {
    if (!this.nickname.trim()) return;
    this.joining.set(true);
    this.joinError.set('');
    this.needJoin.set(false);
    this.connect();
  }

  private connect(): void {
    this.client.start((): ClientMsg => {
      const token = readString(TOKEN_KEY);
      const nickname = this.nickname.trim();
      const table = this.table.trim();
      return {
        t: 'hello',
        v: PROTOCOL_VERSION,
        role: 'player',
        ...(token ? { token } : {}),
        ...(nickname ? { nickname } : {}),
        ...(table ? { table } : {}),
      };
    });
  }

  private onAuthError(err: ServerError): void {
    this.joining.set(false);
    if (err.code === 'NEED_REGISTER' || err.code === 'BAD_TOKEN') {
      removeKey(TOKEN_KEY);
      this.joinError.set(err.code === 'BAD_TOKEN' ? '先前的身分已失效，請重新加入。' : '');
    } else {
      this.joinError.set(err.message || '無法加入，請稍後再試');
    }
    this.client.stop();
    this.needJoin.set(true);
  }

  /** 按停：用事件時間戳換算畫面中央的格子，立即凍結 */
  protected pressStop(ev: Event): void {
    ev.preventDefault();
    if (this.pressed()) return;
    const reel = this.stopReel();
    if (!reel) return;
    const at = ev instanceof PointerEvent && ev.timeStamp > 0 ? ev.timeStamp : performance.now();
    if (reel.press(at) !== null) this.pressed.set(true);
  }

  protected sendStop(stop: ReelStop): void {
    const s = this.client.spin();
    if (!s) return;
    this.client.send({ t: 'stop', reqId: `stop-${s.info.spinId}`, spinId: s.info.spinId, index: stop.index, lagMs: stop.lagMs });
  }

  protected async claim(): Promise<void> {
    if (this.claiming()) return;
    this.claiming.set(true);
    try {
      const res = await this.client.request((reqId) => ({ t: 'claim', reqId }));
      if (res.t !== 'claimResult') return;
      if (res.ok && res.rank && res.code) {
        this.win.set({ rank: res.rank, code: res.code });
      } else {
        const reason = res.reason ?? 'NOT_RUNNING';
        if (res.retryAfterMs) this.cooldownUntil.set(Date.now() + res.retryAfterMs);
        this.showToast(CLAIM_TEXT[reason], 'error');
      }
    } catch (e) {
      this.showToast((e as ServerError).message ?? '提交失敗，請再試一次', 'error');
    } finally {
      this.claiming.set(false);
    }
  }

  private showToast(text: string, kind: 'error' | 'info'): void {
    this.toast.set({ text, kind });
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toast.set(null), 3500);
  }
}
