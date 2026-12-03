import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { IonContent } from '@ionic/angular';
import { PROTOCOL_VERSION, columnLetter } from '@yearend/shared';
import { GameClient } from '../../core/game-client';
import { Reel } from '../../shared/reel';

/**
 * 賓果大螢幕（規格 §5.9）：16:9 橫向、大字高對比、唯讀不需 token。
 * 顯示加入 QR Code、回合與獎項、轉盤／目前號碼、最近 10 個號碼、按停者、得獎者。
 * 三地會場投影同一網址即可。
 */
@Component({
  selector: 'app-display-page',
  imports: [IonContent, Reel],
  providers: [GameClient],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-content [scrollY]="false">
      <div class="stage">
        <div class="screen">
          <!-- 左：加入 -->
          <aside class="panel flex flex-col items-center justify-center gap-[1.2vmin] text-center">
            <img src="assets/img/logo-sign.png" alt="夢想嘉年華" class="w-[85%]" />
            @if (qr()) {
              <img [src]="qr()" alt="加入賓果的 QR Code" class="aspect-square w-[78%] rounded-[1.2vmin] bg-white p-[0.8vmin]" />
            }
            <p class="text-[2.4vmin] font-black">掃描加入賓果</p>
            <p class="break-all text-[1.6vmin] text-muted">{{ joinUrl }}</p>
            @if (view(); as v) {
              <p class="badge badge-neutral h-auto px-[1.4vmin] py-[0.5vmin] text-[1.9vmin] font-bold">在線 {{ v.onlineCount }} 人</p>
            }
          </aside>

          <!-- 中：回合與轉盤 -->
          <main class="panel flex flex-col items-center justify-center gap-[1.6vmin] text-center">
            @if (client.conn() !== 'open' && client.offlineSince() !== null) {
              <p class="badge badge-warning h-auto px-[1.4vmin] py-[0.6vmin] text-[2vmin] font-bold">連線中斷，重新連線中…</p>
            }
            @if (view(); as v) {
              @switch (v.phase) {
                @case ('idle') {
                  <p class="text-[6vmin] font-black">賓果即將開始</p>
                  <p class="text-[2.8vmin] text-muted">請掃描左側 QR Code 加入</p>
                }
                @case ('ended') {
                  <p class="text-[6vmin] font-black">本場賓果已結束</p>
                  <p class="text-[2.8vmin] text-muted">感謝參與！</p>
                }
                @default {
                  @if (v.round; as r) {
                    <p class="text-[2.6vmin] font-bold text-muted">第 {{ r.no }} 輪{{ r.status === 'PENDING' ? '・即將開始' : r.status === 'CLOSED' ? '・已結束' : '' }}{{ r.paused ? '・暫停中' : '' }}</p>
                    <h1 class="text-[5.4vmin] leading-tight font-black">{{ r.title }}</h1>
                    @if (r.prize) {
                      <p class="text-[3vmin] font-bold text-primary">獎項：{{ r.prize }}</p>
                    }
                    <p class="text-[2.2vmin] text-muted">名額 {{ r.winnersCount }}/{{ r.winnerLimit }}・連成 {{ r.linesRequired }} 條線</p>
                  }
                  <div class="w-[92%]">
                    <app-reel [spin]="client.spin()" [result]="client.lastDraw()" [idleNumber]="v.drawn.at(-1) ?? null" [itemHeight]="reelHeight()" />
                  </div>
                  <p class="min-h-[4vmin] text-[3vmin] font-black" aria-live="polite">
                    @if (v.spin; as s) {
                      @if (s.stopperNickname) {
                        按停者：<span class="text-primary">{{ s.stopperNickname }}</span>・{{ countdown() }} 秒
                      } @else {
                        系統抽號中…
                      }
                    } @else if (lastText()) {
                      {{ lastText() }}
                    }
                  </p>
                }
              }
            } @else {
              <span class="loading loading-dots loading-lg text-secondary"></span>
            }
          </main>

          <!-- 右：最近號碼與得獎者 -->
          <aside class="panel flex flex-col gap-[1.4vmin]">
            <h2 class="text-[2.6vmin] font-black">最近號碼</h2>
            <div class="grid grid-cols-5 gap-[0.8vmin]">
              @for (d of view()?.recent ?? []; track d.seq; let first = $first) {
                <span class="grid aspect-square place-items-center rounded-full text-[2.6vmin] font-black tabular-nums" [class]="first ? 'bg-primary text-primary-content' : 'bg-base-300'">
                  <span class="leading-none"><small class="block text-[1.3vmin]">{{ letter(d.number) }}</small>{{ d.number }}</span>
                </span>
              }
            </div>
            <p class="text-[1.8vmin] text-muted">已開 {{ view()?.drawn?.length ?? 0 }} / 75</p>
            <h2 class="mt-[1vmin] text-[2.6vmin] font-black">得獎者</h2>
            <ol class="flex flex-col gap-[0.6vmin] overflow-hidden">
              @for (w of view()?.winners ?? []; track w.rank) {
                <li class="flex items-baseline gap-[1vmin] text-[2.4vmin]">
                  <span class="font-black text-primary">#{{ w.rank }}</span>
                  <span class="truncate font-bold">{{ w.nickname }}</span>
                  @if (w.table) {
                    <span class="text-[1.8vmin] text-muted">{{ w.table }} 桌</span>
                  }
                </li>
              } @empty {
                <li class="text-[2vmin] text-muted">尚無</li>
              }
            </ol>
          </aside>
        </div>
      </div>
    </ion-content>
  `,
  styles: `
    ion-content {
      --background: #13203d;
    }
    .stage {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      background: #13203d url('/assets/img/key-visual.jpg') center / cover no-repeat;
    }
    .stage::before {
      content: '';
      position: absolute;
      inset: 0;
      background: rgba(19, 32, 61, 0.45);
    }
    .screen {
      position: relative;
      width: min(100vw, calc(100vh * 16 / 9));
      aspect-ratio: 16 / 9;
      display: grid;
      grid-template-columns: 24% 1fr 26%;
      gap: 1.6vmin;
      padding: 2.4vmin;
    }
    .panel {
      background: rgba(255, 243, 225, 0.94);
      border-radius: 2.4vmin;
      padding: 2.4vmin;
      color: var(--color-base-content);
      min-height: 0;
    }
  `,
})
export class DisplayPage implements OnDestroy {
  protected readonly client = inject(GameClient);
  protected readonly view = this.client.displayView;
  protected readonly joinUrl = `${location.origin}/bingo`;
  protected readonly qr = signal<string | null>(null);
  private readonly tick = signal(0);
  private readonly ticker = setInterval(() => this.tick.update((x) => x + 1), 250);
  private readonly vmin = signal(Math.min(innerWidth, innerHeight));
  private readonly onResize = () => this.vmin.set(Math.min(innerWidth, innerHeight));

  protected readonly reelHeight = computed(() => Math.round(this.vmin() * 0.16));
  protected readonly countdown = computed(() => {
    this.tick();
    const s = this.client.spin();
    if (!s) return 0;
    return Math.max(0, Math.ceil((s.info.deadlineInMs - (performance.now() - s.receivedAt)) / 1000));
  });
  protected readonly lastText = computed(() => {
    const d = this.client.lastDraw();
    if (!d) return '';
    return d.by === 'player' && d.stopperNickname ? `${d.stopperNickname} 停在 ${columnLetter(d.number)} ${d.number}！` : `系統抽出 ${columnLetter(d.number)} ${d.number}`;
  });

  constructor() {
    addEventListener('resize', this.onResize);
    this.client.start(() => ({ t: 'hello', v: PROTOCOL_VERSION, role: 'display' }));
    void import('qrcode').then(async (QR) => {
      const url = await QR.toDataURL(this.joinUrl, { margin: 1, width: 480, color: { dark: '#253557', light: '#ffffff' } });
      this.qr.set(url);
    });
  }

  ngOnDestroy(): void {
    clearInterval(this.ticker);
    removeEventListener('resize', this.onResize);
  }

  protected letter(n: number): string {
    return columnLetter(n);
  }
}
