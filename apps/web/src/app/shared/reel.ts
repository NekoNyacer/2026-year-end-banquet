import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  NgZone,
  OnDestroy,
  afterNextRender,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChildren,
} from '@angular/core';
import { columnLetter, reelNumberAt, reelPosition, reelSpeed } from '@yearend/shared';
import type { LastDraw, ReelSpin } from '../core/game-client';

type Phase = 'idle' | 'spinning' | 'frozen' | 'settling' | 'done';

const SLOT_OFFSETS = [-3, -2, -1, 0, 1, 2, 3];
const FREEZE_SNAP_MS = 90;
/** 記住最近幾個影格畫出的位置（60 fps 約 0.5 秒），按停時找「手指按下當下畫面上那一格」 */
const PAINT_HISTORY = 30;
/** 最高轉速時號碼變淡的比例 */
const SPEED_DIM = 0.25;

export interface ReelStop {
  index: number;
  /** 按停者看到的畫面（影格時間）到送出時的毫秒數，含事件排隊 */
  lagMs: number;
}

interface PaintedFrame {
  spinId: string;
  /** rAF 時間（與 event.timeStamp、performance.now() 同一時間基準） */
  at: number;
  pos: number;
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

/**
 * 轉盤：一條循環的號碼帶，位置由共用的 reelPosition(t) 決定（前後端同一套數學）。
 *
 * - 畫面中央「指針」所在的格子 = floor(pos)，也就是伺服器會開出的號碼。
 * - 按停者按下的瞬間，以「手指按下時畫面上已畫出的那一格」為準（不是事件時間點的理論位置：
 *   兩者最多差一個影格，轉速快時剛好會跨到下一格），立即凍結在該格並送出 index；伺服器驗證後廣播 draw。
 * - 其他人收到 draw 後，有 index 就停在同一格（按停者看到的那格），系統抽號則減速停到該號碼。
 * - 速度忽快忽慢、轉越快號碼越淡：看得到號碼、有機會瞄準，但不容易。
 */
@Component({
  selector: 'app-reel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="reel" [style.--h.px]="itemHeight()" [class.reel-live]="phase() === 'spinning'" [class.reel-done]="phase() === 'done'">
      <div class="reel-window">
        @for (k of slots; track k) {
          <div class="reel-item" #item [class.reel-center]="k === 0">
            <span class="reel-letter"></span><span class="reel-num"></span>
          </div>
        }
      </div>
      <div class="reel-fade" aria-hidden="true"></div>
      <div class="reel-marker" aria-hidden="true"><span></span><span></span></div>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .reel {
      --h: 88px;
      position: relative;
      height: calc(var(--h) * 2.4);
      border-radius: var(--radius-box);
      background: linear-gradient(#1b2744, #253557 30%, #253557 70%, #1b2744);
      overflow: hidden;
      user-select: none;
      -webkit-user-select: none;
      touch-action: manipulation;
    }
    /*
     * 效能：號碼每個影格都在移動，不要用 filter、mask-image、text-shadow（每個影格都得重新繪製）。
     * 2026-12-03 在 Docker 的 WebKit 實測影格間隔中位數：filter: blur() 3–4 秒、text-shadow 150–200 ms、
     * 都不用 41 ms（Chromium 都約 20 ms）。上下淡出用 .reel-fade 疊一層漸層；轉快時看不清楚改用透明度（paint()）。
     */
    .reel-window {
      position: absolute;
      inset: 0;
    }
    .reel-fade {
      position: absolute;
      inset: 0;
      pointer-events: none;
      background: linear-gradient(#1b2744, rgb(27 39 68 / 0) 32%, rgb(27 39 68 / 0) 68%, #1b2744);
    }
    .reel-item {
      position: absolute;
      left: 0;
      right: 0;
      top: 50%;
      height: var(--h);
      margin-top: calc(var(--h) / -2);
      display: flex;
      align-items: center;
      justify-content: center;
      gap: calc(var(--h) * 0.08);
      color: #fff;
      font-weight: 900;
      will-change: transform;
    }
    .reel-letter {
      font-size: calc(var(--h) * 0.3);
      color: var(--color-gold-bright);
      transform: translateY(-20%);
    }
    .reel-num {
      font-size: calc(var(--h) * 0.68);
      font-variant-numeric: tabular-nums;
      letter-spacing: 0.02em;
      line-height: 1;
    }
    .reel-marker {
      position: absolute;
      left: 0;
      right: 0;
      top: 50%;
      height: var(--h);
      margin-top: calc(var(--h) / -2);
      border-top: 3px solid var(--color-gold);
      border-bottom: 3px solid var(--color-gold);
      pointer-events: none;
      background: rgba(255, 209, 102, 0.08);
    }
    .reel-marker span {
      position: absolute;
      top: 50%;
      width: 0;
      height: 0;
      border: 12px solid transparent;
      margin-top: -12px;
    }
    .reel-marker span:first-child {
      left: 0;
      border-left-color: var(--color-primary);
    }
    .reel-marker span:last-child {
      right: 0;
      border-right-color: var(--color-primary);
    }
    .reel-done .reel-marker {
      background: rgba(221, 64, 59, 0.35);
      animation: flash 0.6s ease-out 2;
    }
    @keyframes flash {
      50% {
        background: rgba(255, 209, 102, 0.55);
      }
    }
  `,
})
export class Reel implements OnDestroy {
  readonly spin = input<ReelSpin | null>(null);
  /** 本轉盤的開號結果（spinId 不符時忽略） */
  readonly result = input<LastDraw | null>(null);
  /** 沒有轉盤時中央顯示的號碼（例如最後開出的號碼）；null 顯示「?」 */
  readonly idleNumber = input<number | null>(null);
  readonly itemHeight = input(88);
  /** 按停者按下時送出：格子序號，以及那個畫面落後送出時刻多少毫秒（伺服器據此放寬容忍窗） */
  readonly stopped = output<ReelStop>();

  protected readonly slots = SLOT_OFFSETS;
  readonly phase = signal<Phase>('idle');

  private readonly items = viewChildren<ElementRef<HTMLElement>>('item');
  private readonly zone = inject(NgZone);

  private spinRef: ReelSpin | null = null;
  private settledSpinId: string | null = null;
  private frozenFrom = 0;
  private frozenAt = 0;
  private frozenIdx = 0;
  private settleFrom = 0;
  private settleTo = 0;
  private settleStart = 0;
  private settleDur = 0;
  /** 系統抽號但號碼帶上找不到時，直接顯示這個號碼 */
  private override: number | null = null;
  private raf = 0;
  private lastText: string[] = [];
  private painted: PaintedFrame[] = [];

  constructor() {
    effect(() => {
      const s = this.spin();
      untracked(() => this.onSpinChange(s));
    });
    effect(() => {
      const r = this.result();
      untracked(() => this.onResult(r));
    });
    effect(() => {
      this.idleNumber();
      untracked(() => this.paint(performance.now()));
    });
    afterNextRender(() => {
      this.zone.runOutsideAngular(() => {
        const loop = (t: number) => {
          this.paint(t);
          this.raf = requestAnimationFrame(loop);
        };
        this.raf = requestAnimationFrame(loop);
      });
    });
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.raf);
  }

  /**
   * 按停：找出手指按下時（event.timeStamp，與 rAF、performance.now() 同一時間基準）畫面上顯示的影格，
   * 以該影格的中央格子立即凍結。回傳送出的 index；不在轉動中回傳 null。
   */
  press(at: number = performance.now()): number | null {
    if (this.phase() !== 'spinning' || !this.spinRef) return null;
    const seen = this.seenFrame(this.spinRef, at);
    const now = performance.now();
    const idx = Math.floor(seen.pos);
    this.frozenFrom = seen.pos;
    this.frozenAt = now;
    this.frozenIdx = idx;
    this.phase.set('frozen');
    this.stopped.emit({ index: idx, lagMs: Math.max(0, Math.round(now - seen.at)) });
    return idx;
  }

  /* ───────────── 狀態轉換 ───────────── */

  private onSpinChange(s: ReelSpin | null): void {
    if (!s) {
      this.spinRef = null;
      this.settledSpinId = null;
      this.override = null;
      this.phase.set('idle');
      return;
    }
    if (this.spinRef?.info.spinId === s.info.spinId) {
      this.spinRef = s;
      return;
    }
    this.spinRef = s;
    this.override = null;
    this.settledSpinId = null;
    this.phase.set('spinning');
    const r = this.result();
    if (r && r.spinId === s.info.spinId) this.onResult(r);
  }

  private onResult(r: LastDraw | null): void {
    const s = this.spinRef;
    if (!r || !s || r.spinId !== s.info.spinId || this.settledSpinId === r.spinId) return;
    this.settledSpinId = r.spinId;
    const now = performance.now();
    const p0 = this.currentPos(now);
    const n = s.info.reel.numbers.length;
    let target: number | null = null;

    if (r.index !== undefined && reelNumberAt(s.info.reel, r.index) === r.number) {
      target = r.index + 0.5;
      // 落後太多就往前多轉幾圈，維持「只往前轉」的感覺
      if (target < p0 - 1.5) target += n * Math.ceil((p0 - target + 3) / n);
    } else {
      const start = Math.floor(p0) + 3;
      for (let i = start; i < start + n + 1; i++) {
        if (reelNumberAt(s.info.reel, i) === r.number) {
          target = i + 0.5;
          break;
        }
      }
    }

    if (target === null) {
      this.override = r.number;
      this.phase.set('done');
      return;
    }
    this.settleFrom = p0;
    this.settleTo = target;
    this.settleStart = now;
    const dist = Math.abs(target - p0);
    this.settleDur = this.phase() === 'frozen' && dist < 0.6 ? 120 : Math.min(1800, Math.max(450, 350 + dist * 22));
    this.phase.set('settling');
  }

  /* ───────────── 位置計算 ───────────── */

  private posSpinning(s: ReelSpin, at: number): number {
    return reelPosition(s.info.reel, s.info.elapsedMs + (at - s.receivedAt));
  }

  /**
   * 時間點 at 時畫面上顯示的位置＝at 之前最後畫出的影格。
   * 影格再舊也用它：手機卡頓時，使用者眼睛看到的就是那個卡住的畫面（2026-12-03 E2E 在 WebKit 驗證）。
   * 只有本次轉盤還沒畫出任何影格、或事件比保留的影格都早時，才退回理論位置。
   */
  private seenFrame(s: ReelSpin, at: number): { pos: number; at: number } {
    for (let i = this.painted.length - 1; i >= 0; i--) {
      const f = this.painted[i]!;
      if (f.spinId !== s.info.spinId) break;
      // +1 ms：瀏覽器會把時間戳粗化，避免同一時刻的影格被誤判為「之後」
      if (f.at <= at + 1) return f;
    }
    return { pos: this.posSpinning(s, at), at };
  }

  private currentPos(now: number): number {
    const s = this.spinRef;
    if (!s) return 0.5;
    switch (this.phase()) {
      case 'spinning':
        return this.posSpinning(s, now);
      case 'frozen': {
        const t = Math.min(1, (now - this.frozenAt) / FREEZE_SNAP_MS);
        return this.frozenFrom + (this.frozenIdx + 0.5 - this.frozenFrom) * easeOutCubic(t);
      }
      case 'settling':
      case 'done': {
        const t = this.settleDur ? Math.min(1, (now - this.settleStart) / this.settleDur) : 1;
        if (t >= 1 && this.phase() === 'settling') this.zone.run(() => this.phase.set('done'));
        return this.settleFrom + (this.settleTo - this.settleFrom) * easeOutCubic(t);
      }
      default:
        return 0.5;
    }
  }

  /* ───────────── 繪製（rAF，在 Angular 之外直接改 DOM） ───────────── */

  private paint(now: number): void {
    const els = this.items();
    if (els.length === 0) return;
    const s = this.spinRef;
    const h = this.itemHeight();
    const phase = this.phase();

    if (!s || this.override !== null) {
      const n = this.override ?? this.idleNumber();
      els.forEach((el, k) => {
        const off = SLOT_OFFSETS[k]!;
        el.nativeElement.style.transform = `translateY(${off * h}px)`;
        el.nativeElement.style.opacity = off === 0 ? '1' : '0';
        this.setText(k, el.nativeElement, off === 0 ? n : null);
      });
      return;
    }

    const p = this.currentPos(now);
    if (phase === 'spinning') {
      this.painted.push({ spinId: s.info.spinId, at: now, pos: p });
      if (this.painted.length > PAINT_HISTORY) this.painted.shift();
    }

    // 轉速越快號碼越淡（看得到但不清楚）：自由轉動時 0–1，減速停止時漸弱。透明度只需合成，不必重新繪製文字
    let speed = 0;
    if (phase === 'spinning') {
      const m = s.info.reel;
      const v = reelSpeed(m, s.info.elapsedMs + (now - s.receivedAt));
      const vMin = (1 - m.wobble) / m.itemMs;
      const vMax = (1 + m.wobble) / m.itemMs;
      speed = (v - vMin) / Math.max(1e-9, vMax - vMin);
    } else if (phase === 'settling') {
      speed = 1 - Math.min(1, (now - this.settleStart) / Math.max(1, this.settleDur));
    }
    const dim = 1 - SPEED_DIM * Math.min(1, Math.max(0, speed));

    const base = Math.floor(p);
    const frac = p - base;
    els.forEach((el, k) => {
      const off = SLOT_OFFSETS[k]!;
      const y = (off + 0.5 - frac) * h;
      el.nativeElement.style.transform = `translateY(${y}px)`;
      el.nativeElement.style.opacity = (Math.max(0, 1 - Math.abs(y) / (h * 1.6)) * dim).toFixed(3);
      this.setText(k, el.nativeElement, reelNumberAt(s.info.reel, base + off));
    });
  }

  private setText(k: number, el: HTMLElement, n: number | null): void {
    const text = n === null ? '' : String(n);
    if (this.lastText[k] === text) return;
    this.lastText[k] = text;
    const letter = el.firstElementChild as HTMLElement;
    const num = el.lastElementChild as HTMLElement;
    letter.textContent = n === null || n === 0 ? '' : columnLetter(n);
    num.textContent = n === null ? (k === 3 ? '?' : '') : text;
  }
}
