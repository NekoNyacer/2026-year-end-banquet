import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonContent, NavController } from '@ionic/angular';
import { environment } from '../../../environments/environment';
import { Identity } from '../../core/identity';

/**
 * 大門（QR Code 開啟的第一頁）。背景是 Figma 匯出的 `gate-bg.png`（1206×2622，@3x），
 * 切成三段由上往下疊：
 *   1. 屋頂：圖的上段（y 0–392，帳篷、大門招牌、雲），圖裡布幔的最低點在 y=391；
 *   2. 天空：純色 #2991d2（與圖同色，沒有接縫），螢幕比內容高時由這一段伸長。
 *      大標題（招牌＋日期）緊貼在大門招牌下方，摩天輪與旋轉木馬站在地平線上、分列兩側；
 *   3. 地面：圖的下段（y 544–874，地面與彩色道路），登入卡片緊貼在地平線下方。
 * 圖是 `<img>` 絕對定位後用容器裁切，不用 CSS `url()`，這樣建置不會多產生一份重複的圖檔，
 * 路徑也和其他插圖一樣由 `<base href>` 決定（GitHub Pages 的子路徑）。
 *
 * 整頁是可捲動的 `ion-content`：矮螢幕或鍵盤跳出時可以捲動。員工編號只用來對照名冊，沒有密碼。
 */
@Component({
  selector: 'app-gate-page',
  imports: [IonContent, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-content [fullscreen]="true">
      <main class="gate">
        <div class="gate-roof">
          <img class="gate-art" src="assets/img/gate-bg.png" alt="" width="1206" height="2622" />
          <img class="deco deco-balloon-a" src="assets/img/balloon.png" alt="" width="105" height="144" />
          <img class="deco deco-balloon-b" src="assets/img/balloon.png" alt="" width="105" height="144" />
        </div>

        <section class="gate-sky">
          <img class="ride ride-wheel" src="assets/img/ferris-wheel.png" alt="" width="136" height="117" />
          <img class="ride ride-carousel" src="assets/img/carousel.png" alt="" width="138" height="137" />
          <div class="gate-title">
            <img class="gate-logo" src="assets/img/logo-sign.png" alt="Dream Carnival 夢想嘉年華" width="333" height="97" />
            <p class="gate-date bg-neutral text-neutral-content">
              @for (line of dateLines; track line) {
                <span>{{ line }}</span>
              }
            </p>
          </div>
        </section>

        <div class="gate-ground">
          <div class="gate-ground-art" aria-hidden="true">
            <img class="gate-art" src="assets/img/gate-bg.png" alt="" width="1206" height="2622" />
          </div>

          <form class="gate-form card card-border card-line bg-base-100 shadow-lg" (ngSubmit)="submit()">
            <div class="card-body gap-3 p-4">
              <h1 class="card-title text-2xl font-black">歡迎入場</h1>

              <label class="flex flex-col gap-1.5">
                <!-- <span class="text-[15px] font-bold">員工編號</span> -->
                <input
                  class="input w-full text-center text-xl font-bold tracking-widest"
                  [class.input-error]="error()"
                  name="empId"
                  [ngModel]="empId()"
                  (ngModelChange)="empId.set($event); error.set('')"
                  autocomplete="off"
                  autocapitalize="characters"
                  spellcheck="false"
                  enterkeyhint="go"
                  placeholder="請輸入員工編號"
                  aria-describedby="gate-msg"
                  [attr.aria-invalid]="error() ? true : null"
                />
              </label>
              <p id="gate-msg" class="-mt-1 min-h-5 text-sm" [class.text-muted]="!error()" [class.text-error]="error()" [class.font-bold]="error()" [attr.role]="error() ? 'alert' : null">
                {{ error() || identity.roster()?.doc?.hint || '用來產生你的賓果卡與座位' }}
              </p>

              <button type="submit" class="btn btn-primary btn-block text-lg" [disabled]="busy() || !empId().trim()">
                @if (busy()) {
                  <span class="loading loading-spinner loading-sm"></span>
                }
                進入樂園
              </button>
              <!-- <a class="btn btn-ghost btn-block font-bold text-muted" routerLink="/map" routerDirection="root">先逛逛，稍後再輸入</a> -->
            </div>
          </form>
        </div>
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

    /* 設施與標題的大小用 cqw（相對這一欄的寬度）而不是 vw，桌面把這一欄縮小時才不會互相擠壓 */
    .gate {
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
    /* 桌面／平板：這一欄的寬度跟著視窗高度縮放，整個大門剛好一屏放下（欄寬約為視窗高的 0.46 倍，最小 320px）；
       要放在基本規則之後，不然同權重的 width: 100% 會蓋掉它 */
    @media (min-width: 520px) {
      .gate {
        width: clamp(320px, 46vh, 480px);
      }
    }

    /* 背景圖：整張圖按寬度等比放大後貼齊容器的上緣／下緣，容器只露出需要的那一段 */
    .gate-art {
      position: absolute;
      left: 0;
      width: 100%;
      height: auto;
      pointer-events: none;
    }

    /* 1. 屋頂：圖的 y 0–1176 列（css 0–392） */
    .gate-roof {
      position: relative;
      flex: none;
      aspect-ratio: 1206 / 1176;
      overflow: hidden;
    }
    .gate-roof .gate-art {
      top: 0;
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

    /* 2. 天空：大標題緊貼在招牌下方（往上蓋進屋頂最下面一小段，那裡在標題的橫向範圍內是天空），設施站在地平線上 */
    .gate-sky {
      position: relative;
      flex: 1 0 auto;
      min-height: 138px;
      display: flex;
      justify-content: center;
      background: var(--gate-sky);
    }
    .gate-title {
      position: relative;
      z-index: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      margin-top: -10px;
    }
    .gate-logo {
      width: min(250px, 64cqw);
      height: auto;
    }
    .gate-date {
      padding: 4px 14px;
      border-radius: 1rem;
      font-size: 14px;
      font-weight: 700;
      line-height: 1.4;
      text-align: center;
    }
    .gate-date span {
      display: block;
    }
    .ride {
      position: absolute;
      bottom: -2px; /* 往地面裡陷 2px，站得住 */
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

    /* 3. 地面：圖的 y 1632–2622 列（css 544–874）；登入卡片和藝術圖疊在同一格，卡片比圖高時整段跟著長高 */
    .gate-ground {
      position: relative;
      flex: none;
      display: grid;
      background: var(--gate-ground);
    }
    .gate-ground > * {
      grid-area: 1 / 1;
    }
    .gate-ground-art {
      position: relative;
      align-self: end;
      aspect-ratio: 1206 / 990;
      overflow: hidden;
    }
    .gate-ground-art .gate-art {
      bottom: 0;
    }
    .gate-form {
      align-self: start;
      justify-self: center;
      width: min(calc(100% - 40px), 420px);
      margin: 14px 0;
    }
  `,
})
export class GatePage {
  protected readonly identity = inject(Identity);
  private readonly nav = inject(NavController);

  /** 活動資訊分行顯示（「 · 」前後各一行），沒有分隔符就是一行 */
  protected readonly dateLines = environment.event.subtitle.split(/\s*·\s*/).filter(Boolean);

  protected readonly empId = signal(this.identity.empId() ?? '');
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  constructor() {
    // 先把名冊抓好，按下按鈕時比較快；失敗沒關係，送出時會再試一次
    this.identity.ensureRoster().catch(() => undefined);
  }

  protected async submit(): Promise<void> {
    if (this.busy()) return;
    if (!this.empId().trim()) {
      this.error.set('請先輸入員工編號');
      return;
    }
    this.busy.set(true);
    const result = await this.identity.login(this.empId());
    this.busy.set(false);
    if (result === 'ok') {
      await this.nav.navigateRoot('/map', { animated: true, animationDirection: 'forward' });
    } else if (result === 'invalid') {
      this.error.set('找不到這個員工編號，請確認後再試');
    } else {
      this.error.set('名冊載入失敗，請檢查網路後再試');
    }
  }
}
