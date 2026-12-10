import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonRouterLinkWithHref } from '@ionic/angular';

/** 藍色頁首：標題、設施編號小字、右側插圖、可選返回鈕（Figma：節目表、得獎名單） */
@Component({
  selector: 'app-page-header',
  imports: [RouterLink, IonRouterLinkWithHref],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="ph bg-secondary text-secondary-content flex items-center justify-between gap-3">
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
            <p class="text-xs leading-tight font-bold text-gold-bright tracking-wide">{{ kicker() }}</p>
          }
          <h1 class="text-2xl leading-tight font-black tracking-wider">{{ title() }}</h1>
        </div>
      </div>
      @if (art()) {
        <img class="w-16 h-14 object-contain shrink-0" [src]="art()" alt="" width="64" height="56" />
      }
    </header>
  `,
  styles: `
    :host {
      display: block;
    }
    .ph {
      min-height: 68px;
      padding: calc(env(safe-area-inset-top, 0px) + 8px) 16px 8px 20px;
    }
  `,
})
export class PageHeader {
  readonly title = input.required<string>();
  readonly kicker = input<string>('');
  readonly art = input<string>('');
  // readonly back = input<boolean>(false);
}
