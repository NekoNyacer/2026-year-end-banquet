import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { IonContent, IonRouterLinkWithHref, NavController } from '@ionic/angular';
import { environment } from '../../../environments/environment';
import { Identity } from '../../core/identity';

/**
 * 大門（QR Code 開啟的第一頁）：上方天空藍底放招牌與活動資訊，下方一張登入卡片。
 * 版面和其他分頁一樣是 Ionic 頁面（`ion-content` 可捲動、鍵盤跳出時輸入框會被捲進可視範圍、
 * 上下都有安全區留白），所有文字都是真的文字，不再把「進入樂園」烙在整張圖上。
 * 員工編號只用來對照名冊（賓果卡、座位），沒有密碼。
 */
@Component({
  selector: 'app-gate-page',
  imports: [IonContent, FormsModule, RouterLink, IonRouterLinkWithHref],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-content [fullscreen]="true">
      <main class="gate">
        <section class="gate-sky bg-secondary">
          <img class="gate-cloud gate-cloud-a" src="assets/img/cloud-cream-a.png" alt="" width="189" height="108" />
          <img class="gate-cloud gate-cloud-b" src="assets/img/cloud-cream-b.png" alt="" width="250" height="110" />
          <img class="gate-logo" src="assets/img/logo-sign.png" alt="Dream Carnival 夢想嘉年華" width="333" height="97" />
          <p class="gate-date bg-neutral text-neutral-content">{{ env.event.subtitle }}</p>
          <img class="gate-sheep" src="assets/img/sheep-cloud-a.png" alt="" width="274" height="232" />
        </section>

        <form class="gate-form card card-border card-line bg-base-100 shadow-lg" (ngSubmit)="submit()">
          <div class="card-body gap-3.5 p-5">
            <h1 class="card-title text-2xl font-black">歡迎入場</h1>

            <label class="flex flex-col gap-1.5">
              <span class="text-[15px] font-bold">員工編號</span>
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
            <p id="gate-msg" class="-mt-1.5 min-h-5 text-sm" [class.text-muted]="!error()" [class.text-error]="error()" [class.font-bold]="error()" [attr.role]="error() ? 'alert' : null">
              {{ error() || identity.roster()?.doc?.hint || '用來產生你的賓果卡與座位' }}
            </p>

            <button type="submit" class="btn btn-primary btn-block text-lg" [disabled]="busy() || !empId().trim()">
              @if (busy()) {
                <span class="loading loading-spinner loading-sm"></span>
              }
              進入樂園
            </button>
            <a class="btn btn-ghost btn-block font-bold text-muted" routerLink="/map" routerDirection="root">先逛逛，稍後再輸入</a>
          </div>
        </form>
      </main>
    </ion-content>
  `,
  styles: `
    /* 上半藍、下半奶油：頁面被下拉或回彈時露出的底色也對得上 */
    ion-content {
      --background: linear-gradient(var(--color-secondary) 0 50%, var(--color-base-200) 50% 100%);
    }
    .gate {
      min-height: 100%;
      display: flex;
      flex-direction: column;
      padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 28px);
    }
    .gate-sky {
      position: relative;
      flex: 1 0 auto;
      min-height: 300px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 14px;
      /* 底部多留一段，讓登入卡片往上疊進天空、小羊從卡片後面探出頭 */
      padding: calc(env(safe-area-inset-top, 0px) + 36px) 24px 96px;
      overflow: hidden;
      text-align: center;
    }
    .gate-cloud {
      position: absolute;
      height: auto;
      pointer-events: none;
    }
    .gate-cloud-a {
      top: calc(env(safe-area-inset-top, 0px) + 20px);
      left: -36px;
      width: 128px;
    }
    .gate-cloud-b {
      top: calc(env(safe-area-inset-top, 0px) + 84px);
      right: -52px;
      width: 164px;
    }
    .gate-logo {
      position: relative;
      width: min(300px, 80vw);
      height: auto;
    }
    .gate-date {
      position: relative;
      max-width: 100%;
      padding: 6px 16px;
      border-radius: 1.25rem;
      font-size: 14px;
      font-weight: 700;
      line-height: 1.4;
    }
    .gate-sheep {
      position: absolute;
      right: max(20px, calc(50% - 190px));
      bottom: 44px;
      width: 88px;
      height: auto;
      pointer-events: none;
    }
    .gate-form {
      position: relative;
      width: min(calc(100% - 40px), 420px);
      margin: -56px auto 0;
    }
  `,
})
export class GatePage {
  protected readonly env = environment;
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
