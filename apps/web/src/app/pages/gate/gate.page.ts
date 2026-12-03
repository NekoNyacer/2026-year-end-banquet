import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { IonContent, IonRouterLinkWithHref, NavController } from '@ionic/angular';
import { Identity } from '../../core/identity';

/**
 * 大門（QR Code 開啟的第一頁）。插圖為 Figma「大門-首頁」1x 匯出；
 * 「進入樂園」招牌文字烙在圖上，上面疊一個同位置的透明按鈕，和下方的「進入樂園」按鈕一樣會送出員工編號。
 * 員工編號只用來對照名冊（賓果卡、座位），沒有密碼。
 */
@Component({
  selector: 'app-gate-page',
  imports: [IonContent, FormsModule, RouterLink, IonRouterLinkWithHref],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-content [fullscreen]="true" [scrollY]="false">
      <main class="gate">
        <div class="art">
          <img src="assets/img/gate.png" alt="夢想嘉年華園區大門，馬戲團帳篷、摩天輪與吉祥物小羊" />
          <button type="button" class="enter" (click)="submit()" [disabled]="busy()">
            <span class="sr-only">進入樂園</span>
          </button>

          <form class="login card card-border card-line bg-base-100/95 shadow-lg" (ngSubmit)="submit()">
            <label class="flex flex-col gap-1.5">
              <span class="text-[15px] font-black">員工編號</span>
              <input
                class="input w-full text-center text-xl font-bold tracking-widest"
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
            <p id="gate-msg" class="min-h-5 text-sm" [class.text-error]="error()" [class.font-bold]="error()" [attr.role]="error() ? 'alert' : null">
              {{ error() || identity.roster()?.doc?.hint || '用來產生你的賓果卡與座位' }}
            </p>
            <button type="submit" class="btn btn-primary btn-block text-lg" [disabled]="busy() || !empId().trim()">
              @if (busy()) {
                <span class="loading loading-spinner loading-sm"></span>
              }
              進入樂園
            </button>
            <a class="skip" routerLink="/map" routerDirection="root">先逛逛，稍後再輸入</a>
          </form>
        </div>
      </main>
    </ion-content>
  `,
  styles: `
    ion-content {
      --background: linear-gradient(#2991d2 0 50%, #f5dcbc 50% 100%);
    }
    .gate {
      min-height: 100%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      position: relative;
    }
    .art {
      position: relative;
      width: min(100vw, calc(100vh * 402 / 874));
      aspect-ratio: 402 / 874;
    }
    .art img {
      display: block;
      width: 100%;
      height: 100%;
    }
    .enter {
      position: absolute;
      left: 23%;
      top: 47.5%;
      width: 55%;
      height: 10.5%;
      border-radius: 14px;
    }
    .enter:active {
      background: rgba(255, 255, 255, 0.18);
    }
    .enter:focus-visible {
      outline: 3px solid var(--color-gold-bright);
      outline-offset: 4px;
    }
    .login {
      position: absolute;
      left: 6%;
      right: 6%;
      bottom: 3%;
      gap: 6px;
      padding: 14px 16px 12px;
    }
    .skip {
      align-self: center;
      font-size: 14px;
      font-weight: 700;
      text-decoration: underline;
      text-underline-offset: 3px;
      color: var(--color-muted, inherit);
    }
  `,
})
export class GatePage {
  protected readonly identity = inject(Identity);
  private readonly nav = inject(NavController);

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
