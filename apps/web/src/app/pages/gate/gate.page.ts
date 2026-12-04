import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonContent, NavController } from '@ionic/angular';
import { environment } from '../../../environments/environment';
import { Identity } from '../../core/identity';

/** idle：輸入中；scan：驗票（掃描光、發光、蓋章）；enter：穿過大門（放大＋閃光），結束後換到首頁 */
type Phase = 'idle' | 'scan' | 'enter';

const SCAN_MS = 1500;
const ENTER_MS = 950;

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * 大門（QR Code 開啟的第一頁）：一整屏的園區背景，前景是一張直式入場門票，員工編號直接填在票根的 No. 欄。
 *
 * 背景是 Figma 匯出的 `gate-bg.png`（1206×2622，@3x），只取兩段：
 *   - 屋頂：圖的上段（y 0–1176），貼齊畫面上緣；
 *   - 地面：圖的下段（y 1632–2622，地平線與彩色道路），貼齊畫面下緣；
 *   中間是純色天空 #2991d2（與圖同色），摩天輪與旋轉木馬站在地平線上。
 * 圖是 `<img>` 絕對定位後用容器裁切，不用 CSS `url()`，這樣建置不會多產生一份重複的圖檔，
 * 路徑也和其他插圖一樣由 `<base href>` 決定（GitHub Pages 的子路徑）。
 *
 * 門票寬度依畫面高度計算，讓整頁盡量一屏放下；太矮的裝置票券停在最小寬度，整頁改為可捲動。
 * 員工編號只用來對照名冊，沒有密碼。
 */
@Component({
  selector: 'app-gate-page',
  imports: [IonContent, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-content [fullscreen]="true" [scrollY]="phase() === 'idle'">
      <main class="gate" [class.is-scan]="phase() !== 'idle'" [class.is-enter]="phase() === 'enter'">
        <div class="gate-scene" aria-hidden="true">
          <div class="gate-ground">
            <img class="gate-art" src="assets/img/gate-bg.png" alt="" width="1206" height="2622" />
          </div>
          <img class="ride ride-wheel" src="assets/img/ferris-wheel.png" alt="" width="136" height="117" />
          <img class="ride ride-carousel" src="assets/img/carousel.png" alt="" width="138" height="137" />
          <div class="gate-roof">
            <img class="gate-art" src="assets/img/gate-bg.png" alt="" width="1206" height="2622" />
            <img class="deco deco-balloon-a" src="assets/img/balloon.png" alt="" width="105" height="144" />
            <img class="deco deco-balloon-b" src="assets/img/balloon.png" alt="" width="105" height="144" />
          </div>
        </div>

        <div class="gate-stage">
          <!-- 入場門票（直式）：上半是票面插圖，下半是票根 -->
          <form class="ticket" [class.is-error]="error()" (ngSubmit)="submit()">
            <h1 class="sr-only">夢想嘉年華 入場門票</h1>
            <img class="ticket-main" src="assets/img/ticket-main.webp" alt="" width="803" height="388" />

            <div class="ticket-stub">
              <p class="stub-org">
                <span aria-hidden="true">✦</span>{{ env.event.org }}<span aria-hidden="true">✦</span>
              </p>
              <img class="stub-wheel" src="assets/img/ticket-wheel.webp" alt="" width="340" height="208" />
              <label class="stub-no">
                <span class="stub-no-label" aria-hidden="true">No.</span>
                <span class="sr-only">員工編號</span>
                <input
                  class="stub-input"
                  name="empId"
                  [ngModel]="empId()"
                  (ngModelChange)="empId.set($event); error.set('')"
                  [readonly]="phase() !== 'idle'"
                  autocomplete="off"
                  autocapitalize="characters"
                  spellcheck="false"
                  enterkeyhint="go"
                  placeholder="員工編號"
                  aria-describedby="gate-msg"
                  [attr.aria-invalid]="error() ? true : null"
                />
              </label>
              <p id="gate-msg" class="stub-msg" [class.is-error]="error()" [attr.role]="error() ? 'alert' : null" aria-live="polite">
                @if (phase() !== 'idle') {
                  驗票成功，歡迎入場！
                } @else {
                  {{ error() || identity.roster()?.doc?.hint || '輸入員工編號，取得賓果卡與座位' }}
                }
              </p>
              <!-- 按鈕放在原本條碼的位置，條紋只是裝飾 -->
              <button type="submit" class="stub-btn" [disabled]="busy() || phase() !== 'idle' || !empId().trim()">
                @if (busy()) {
                  <span class="loading loading-spinner loading-sm"></span>
                }
                {{ phase() === 'idle' ? '驗票入場' : '✓ 驗票成功' }}
              </button>
              <p class="stub-date">{{ ticketDate }}</p>

              <span class="stamp" aria-hidden="true">
                <b>已入場</b>
                <small>ADMITTED</small>
              </span>
            </div>
            <span class="scan-line" aria-hidden="true"></span>
          </form>
        </div>

        <div class="gate-flash" aria-hidden="true"></div>
      </main>
    </ion-content>
  `,
  styles: `
    :host {
      --gate-sky: #2991d2; /* 與 gate-bg.png 的天空同色 */
      --gate-ground: #f3daba; /* 與 gate-bg.png 的地面同色 */
    }
    /* 手機：頁面被下拉或回彈時露出的底色對得上；寬螢幕：大門是一欄手機寬度，兩側用深藍收邊 */
    ion-content {
      --background: linear-gradient(var(--gate-sky) 0 60%, var(--gate-ground) 60% 100%);
    }
    @media (min-width: 520px) {
      ion-content {
        --background: var(--color-neutral);
      }
    }

    /* 尺寸用 cqw（相對這一欄的寬度）而不是 vw，桌面把這一欄縮小時才不會互相擠壓 */
    .gate {
      /* 門票上方保留的高度：露出屋頂的圓形徽章；下方留邊 */
      --top: calc(env(safe-area-inset-top, 0px) + 62cqw);
      --bottom: calc(env(safe-area-inset-bottom, 0px) + 16px);
      position: relative;
      container-type: inline-size;
      min-height: 100%;
      width: 100%;
      max-width: 480px;
      margin-inline: auto;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      background: var(--gate-sky);
    }
    /* 桌面／平板：這一欄的寬度跟著視窗高度縮放；要放在基本規則之後，不然同權重的 width: 100% 會蓋掉它 */
    @media (min-width: 520px) {
      .gate {
        width: clamp(320px, 46vh, 480px);
      }
    }

    /* ---------- 背景 ---------- */
    .gate-scene {
      position: absolute;
      z-index: 0; /* 自成堆疊層，裡面屋頂的 z-index 才不會蓋到門票 */
      inset: 0;
      overflow: hidden;
      /* 進場時朝屋頂的徽章放大（徽章中心約在屋頂高度的 54%） */
      transform-origin: 50% 52cqw;
    }
    .gate-art {
      position: absolute;
      left: 0;
      width: 100%;
      height: auto;
      pointer-events: none;
    }
    .gate-roof {
      position: absolute;
      z-index: 2;
      top: 0;
      left: 0;
      width: 100%;
      aspect-ratio: 1206 / 1176;
      overflow: hidden;
    }
    .gate-roof .gate-art {
      top: 0;
    }
    .gate-ground {
      position: absolute;
      bottom: 0;
      left: 0;
      width: 100%;
      aspect-ratio: 1206 / 990;
      overflow: hidden;
      background: var(--gate-ground);
    }
    .gate-ground .gate-art {
      bottom: 0;
    }
    .deco {
      position: absolute;
      height: auto;
      pointer-events: none;
    }
    .deco-balloon-a {
      top: calc(env(safe-area-inset-top, 0px) + 6%);
      right: 6%;
      width: 17%;
    }
    .deco-balloon-b {
      top: 31%;
      left: 3%;
      width: 9%;
    }
    /* 設施站在地平線（地面段的上緣）上，往地面裡陷 2px */
    .ride {
      position: absolute;
      z-index: 1;
      bottom: calc(100cqw * 990 / 1206 - 2px);
      height: auto;
      pointer-events: none;
    }
    .ride-wheel {
      left: 4px;
      width: min(26cqw, 108px);
    }
    .ride-carousel {
      right: 2px;
      width: min(24cqw, 100px);
    }

    /* ---------- 門票 ---------- */
    .gate-stage {
      position: relative;
      z-index: 1;
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-end;
      padding: var(--top) 0 var(--bottom);
    }
    /* 寬高比約 1 : 1.42（除以 1.44 多留一點餘裕）；寬度取「欄寬－邊距」與「可用高度 ÷ 1.44」較小者，最小 260px（再小就讓頁面捲動） */
    .ticket {
      --stub: #6b1418; /* 與票根插圖（ticket-wheel）的底色相同 */
      --gold: #f2c766;
      --gold-soft: #f7dc9c;
      position: relative;
      container-type: inline-size;
      width: clamp(260px, min(100cqw - 36px, (100svh - var(--top) - var(--bottom)) / 1.44), 380px);
      display: flex;
      flex-direction: column;
      filter: drop-shadow(0 6px 10px rgb(37 53 87 / 0.3));
    }
    .ticket-main {
      display: block;
      width: 100%;
      height: auto;
    }
    /* 票根：與票面分開一小段，兩塊的圓角在交界處自然形成撕線缺口（同原票券） */
    .ticket-stub {
      position: relative;
      margin-top: 4px;
      padding: 6cqw 8cqw 4.5cqw;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 2.2cqw;
      color: var(--gold-soft);
      background: var(--stub);
      border-radius: 4cqw;
      box-shadow:
        inset 0 0 0 1.2cqw #f6c55a,
        inset 0 0 0 2.6cqw var(--stub),
        inset 0 0 0 3cqw var(--gold);
    }
    .stub-org {
      display: flex;
      align-items: center;
      gap: 3cqw;
      font-size: 4.8cqw;
      font-weight: 900;
      letter-spacing: 0.08em;
    }
    .stub-org span {
      color: var(--gold);
      font-size: 3.8cqw;
    }
    /* 插圖底色與 CSS 底色在不同裝置的色彩管理下可能差一點，邊緣羽化避免看到方框 */
    .stub-wheel {
      width: 46%;
      height: auto;
      -webkit-mask:
        linear-gradient(90deg, #0000, #000 12%, #000 88%, #0000),
        linear-gradient(#0000, #000 10%);
      -webkit-mask-composite: source-in;
      mask:
        linear-gradient(90deg, #0000, #000 12%, #000 88%, #0000),
        linear-gradient(#0000, #000 10%);
      mask-composite: intersect;
    }
    .stub-no {
      display: flex;
      align-items: baseline;
      justify-content: center;
      gap: 2.5cqw;
      width: 100%;
      cursor: text;
    }
    .stub-no-label {
      font-size: 6.4cqw;
      font-weight: 700;
      font-family: Georgia, 'Times New Roman', serif;
    }
    .stub-input {
      min-width: 0;
      flex: 1;
      padding: 0.5cqw 1cqw;
      background: transparent;
      border: 0;
      border-bottom: 2px dashed var(--gold);
      border-radius: 0;
      color: #fff3d6;
      font-size: 7.4cqw;
      font-weight: 900;
      letter-spacing: 0.14em;
      text-align: center;
      caret-color: var(--gold);
      outline: none;
      transition: text-shadow 0.3s, color 0.3s;
    }
    .stub-input::placeholder {
      color: rgb(247 220 156 / 0.5);
      font-size: 5cqw;
      font-weight: 700;
      letter-spacing: 0.1em;
    }
    .stub-input:focus {
      border-bottom-style: solid;
      background: rgb(255 255 255 / 0.06);
    }
    .ticket.is-error .stub-input {
      border-bottom-color: #ff8a80;
    }
    .stub-msg {
      min-height: 1.4em;
      text-align: center;
      font-size: clamp(12px, 3.6cqw, 14px);
      font-weight: 700;
      line-height: 1.4;
      opacity: 0.85;
    }
    .stub-msg.is-error {
      color: #ffb4a8;
      opacity: 1;
    }
    /* 驗票按鈕：佔原本條碼的位置，底下襯一層淡淡的條碼紋當裝飾 */
    .stub-btn {
      position: relative;
      width: 100%;
      height: 13cqw;
      min-height: 44px;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      border: 0;
      border-radius: 999px;
      color: var(--stub);
      font-size: 5.6cqw;
      font-weight: 900;
      letter-spacing: 0.2em;
      background:
        repeating-linear-gradient(90deg, rgb(107 20 24 / 0.13) 0 2px, transparent 2px 5px, rgb(107 20 24 / 0.1) 5px 6px, transparent 6px 10px),
        linear-gradient(#ffe08f, #f2b84b);
      box-shadow:
        0 0 0 2px var(--gold),
        0 3px 0 #b9802c;
      transition: transform 0.1s, filter 0.2s;
      cursor: pointer;
    }
    .stub-btn:active:not(:disabled) {
      transform: translateY(2px);
      box-shadow:
        0 0 0 2px var(--gold),
        0 1px 0 #b9802c;
    }
    .stub-btn:disabled {
      opacity: 0.6;
      cursor: default;
    }
    /* 驗票中按鈕也是 disabled，但要亮著 */
    .is-scan .stub-btn:disabled {
      opacity: 1;
      background: linear-gradient(#fff2c2, #ffd166);
      box-shadow:
        0 0 0 2px #fff3d6,
        0 0 18px 4px rgb(255 209 102 / 0.8);
    }
    .stub-btn:focus-visible {
      outline: 3px solid #fff3d6;
      outline-offset: 3px;
    }
    .stub-date {
      width: 100%;
      display: flex;
      align-items: center;
      gap: 3cqw;
      font-size: 5cqw;
      font-weight: 900;
      letter-spacing: 0.06em;
    }
    .stub-date::before,
    .stub-date::after {
      content: '';
      flex: 1;
      height: 1.5px;
      background: var(--gold);
      opacity: 0.7;
    }

    /* 輸入錯誤：票券左右輕晃 */
    .ticket.is-error {
      animation: shake 0.4s ease-in-out;
    }
    @keyframes shake {
      20%, 60% { translate: -6px 0; }
      40%, 80% { translate: 6px 0; }
    }

    /* ---------- 驗票：掃描光由上往下掃過票券 → 整張票發光 → 蓋上「已入場」章 ---------- */
    .scan-line {
      position: absolute;
      left: -4%;
      right: -4%;
      top: 0;
      height: 3px;
      border-radius: 3px;
      background: #fffbe8;
      box-shadow:
        0 0 8px 3px #ffe9a8,
        0 0 26px 10px rgb(255 214 102 / 0.75),
        0 -40px 50px 6px rgb(255 236 170 / 0.35);
      opacity: 0;
      pointer-events: none;
    }
    .is-scan .scan-line {
      animation: scan 0.85s cubic-bezier(0.45, 0, 0.4, 1) forwards;
    }
    @keyframes scan {
      0% { top: 0; opacity: 0; }
      10% { opacity: 1; }
      88% { opacity: 1; }
      100% { top: 100%; opacity: 0; }
    }
    .is-scan .ticket {
      animation: glow 1.5s ease-out forwards;
    }
    @keyframes glow {
      0%, 45% { filter: drop-shadow(0 6px 10px rgb(37 53 87 / 0.3)); }
      65% { filter: drop-shadow(0 0 18px #ffe08f) drop-shadow(0 0 40px rgb(255 209 102 / 0.9)) brightness(1.12); }
      100% { filter: drop-shadow(0 0 12px #ffe08f) drop-shadow(0 0 28px rgb(255 209 102 / 0.7)) brightness(1.05); }
    }
    .is-scan .stub-input {
      color: #fff;
      text-shadow: 0 0 6px #ffe08f, 0 0 16px #ffd166;
    }
    .stamp {
      position: absolute;
      right: 6cqw;
      top: 8cqw;
      display: grid;
      place-items: center;
      width: 30cqw;
      aspect-ratio: 1;
      border: 1.2cqw double #ff5a4f;
      border-radius: 50%;
      color: #ff5a4f;
      background: rgb(255 90 79 / 0.08);
      rotate: -14deg;
      line-height: 1;
      text-align: center;
      opacity: 0;
      pointer-events: none;
    }
    .stamp b {
      font-size: 6.6cqw;
      font-weight: 900;
      letter-spacing: 0.06em;
      align-self: end;
    }
    .stamp small {
      font-size: 3cqw;
      font-weight: 800;
      letter-spacing: 0.12em;
      align-self: start;
      margin-top: 1.2cqw;
    }
    .is-scan .stamp {
      animation: stamp 0.35s 0.8s cubic-bezier(0.3, 1.6, 0.6, 1) forwards;
    }
    @keyframes stamp {
      from { opacity: 0; scale: 2.2; }
      to { opacity: 0.92; scale: 1; }
    }

    /* ---------- 入場：票券飛進大門、園區朝徽章放大、金色閃光轉場到首頁 ---------- */
    .is-enter .gate-scene {
      animation: zoom-in 0.95s cubic-bezier(0.6, 0, 0.8, 0.4) forwards;
    }
    @keyframes zoom-in {
      to { transform: scale(2.6); }
    }
    .is-enter .ticket {
      animation: fly-in 0.7s cubic-bezier(0.5, 0, 0.75, 0) forwards;
    }
    @keyframes fly-in {
      from {
        transform: none;
        opacity: 1;
        filter: drop-shadow(0 0 12px #ffe08f) brightness(1.05);
      }
      to {
        transform: translateY(-55%) scale(0.18);
        opacity: 0;
        filter: drop-shadow(0 0 12px #ffe08f) brightness(1.6);
      }
    }
    .gate-flash {
      position: absolute;
      inset: 0;
      z-index: 3;
      background: radial-gradient(circle at 50% 52cqw, #fffdf5 0, #fff3e1 45%, #ffe7b0 100%);
      opacity: 0;
      pointer-events: none;
    }
    .is-enter .gate-flash {
      animation: flash 0.95s ease-in forwards;
    }
    @keyframes flash {
      0%, 45% { opacity: 0; }
      100% { opacity: 1; }
    }

    @media (prefers-reduced-motion: reduce) {
      .is-scan .scan-line,
      .is-enter .gate-scene,
      .is-enter .ticket,
      .ticket.is-error {
        animation: none;
      }
      .is-scan .stamp {
        animation-delay: 0s;
        animation-duration: 0.01s;
      }
    }
  `,
})
export class GatePage {
  protected readonly identity = inject(Identity);
  private readonly nav = inject(NavController);

  protected readonly env = environment;
  /** 票根上的日期：2027-01-15 → 2027.01.15 */
  protected readonly ticketDate = environment.event.date.replaceAll('-', '.');

  protected readonly empId = signal(this.identity.empId() ?? '');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly phase = signal<Phase>('idle');

  constructor() {
    // 先把名冊抓好，按下按鈕時比較快；失敗沒關係，送出時會再試一次
    this.identity.ensureRoster().catch(() => undefined);
  }

  protected async submit(): Promise<void> {
    if (this.busy() || this.phase() !== 'idle') return;
    if (!this.empId().trim()) {
      this.error.set('請先輸入員工編號');
      return;
    }
    this.busy.set(true);
    const result = await this.identity.login(this.empId());
    this.busy.set(false);
    if (result === 'ok') {
      await this.playEntrance();
      await this.nav.navigateRoot('/map', { animated: true, animationDirection: 'forward' });
    } else if (result === 'invalid') {
      this.error.set('找不到這個員工編號，請確認後再試');
    } else {
      this.error.set('名冊載入失敗，請檢查網路後再試');
    }
  }

  /** 驗票動畫 → 入場動畫；使用者偏好減少動態時縮短成一下 */
  private async playEntrance(): Promise<void> {
    (document.activeElement as HTMLElement | null)?.blur(); // 收起鍵盤，動畫才看得到全貌
    const reduce = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    this.phase.set('scan');
    navigator.vibrate?.(30);
    await wait(reduce ? 600 : SCAN_MS);
    this.phase.set('enter');
    await wait(reduce ? 300 : ENTER_MS);
  }
}
