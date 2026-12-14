import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonRouterLinkWithHref } from '@ionic/angular';

/** 深藍放射光頁首（照周邊提案）：膠囊小標、標題、右側插圖、閃爍星星、底邊彩旗；可選返回鈕 */
@Component({
  selector: 'app-page-header',
  imports: [RouterLink, IonRouterLinkWithHref],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="ph carnival-sky flex items-center justify-between gap-3">
      <div class="flex items-center gap-2 min-w-0">
        <!-- @if (back()) {
          <a class="btn btn-circle btn-primary shrink-0" routerLink="/map" routerDirection="back" aria-label="回到園區地圖">
            <svg viewBox="0 0 24 24" class="size-6 fill-none stroke-current stroke-[2.6]" aria-hidden="true">
              <path d="M19 12H5M11 6l-6 6 6 6" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </a>
        } -->
        <div>
          @if (kicker()) {
            <p class="carnival-pill mb-1.5">{{ kicker() }}</p>
          }
          <h1 class="text-2xl leading-tight font-black tracking-wider">{{ title() }}</h1>
        </div>
      </div>
      @if (art()) {
        <img class="art relative w-16 h-14 object-contain shrink-0" [src]="art()" alt="" width="64" height="56" />
      }
      <span class="star star-a" aria-hidden="true">✦</span>
      <span class="star star-b" aria-hidden="true">✦</span>
      <span class="bunting" aria-hidden="true"></span>
    </header>
  `,
  styles: `
    :host {
      display: block;
    }
    .ph {
      min-height: 78px;
      padding: calc(env(safe-area-inset-top, 0px) + 10px) 16px 14px 20px;
    }
    .art {
      filter: drop-shadow(0 3px 0 rgba(4, 31, 62, 0.6));
    }
    .star {
      position: absolute;
      color: var(--color-gold);
      text-shadow: 0 0 10px rgba(245, 185, 66, 0.45);
      animation: starTwinkle 2.8s ease-in-out infinite;
      pointer-events: none;
    }
    .star-a {
      right: 92px;
      top: calc(env(safe-area-inset-top, 0px) + 12px);
      font-size: 14px;
    }
    .star-b {
      right: 18px;
      bottom: 12px;
      font-size: 11px;
      color: #f7f1e4;
      animation-delay: -1.2s;
    }
  `,
})
export class PageHeader {
  readonly title = input.required<string>();
  readonly kicker = input<string>('');
  readonly art = input<string>('');
  // readonly back = input<boolean>(false);
}
