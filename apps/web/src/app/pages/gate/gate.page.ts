import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonContent, IonRouterLinkWithHref } from '@ionic/angular';

/**
 * 大門（QR Code 開啟的第一頁）。插圖為 Figma「大門-首頁」1x 匯出；
 * 「進入樂園」招牌文字烙在圖上，上面疊一個同位置的透明連結。
 */
@Component({
  selector: 'app-gate-page',
  imports: [IonContent, RouterLink, IonRouterLinkWithHref],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-content [fullscreen]="true" [scrollY]="false">
      <main class="gate">
        <div class="art">
          <img src="assets/img/gate.png" alt="夢想嘉年華園區大門，馬戲團帳篷、摩天輪與吉祥物小羊" />
          <a class="enter" routerLink="/map" routerDirection="root">
            <span class="sr-only">進入樂園</span>
          </a>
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
  `,
})
export class GatePage {}
