import { ChangeDetectionStrategy, Component, ElementRef, afterRenderEffect, input, output, viewChild } from '@angular/core';
import type { KaniDoc } from '../core/content';

export type KaniKind = 'expr' | 'pose';

/** 挑到的項目；動作的 key 為 'idle' 時是「站好」。expression＝適合這個動作的表情 */
export interface KaniChoice {
  key: string;
  expression?: string;
}

/**
 * 卡尼表情／動作的橫向小圖列（拍照頁、角色介紹頁共用）：邊挑邊看得到卡尼的變化。
 * 文字顏色跟著外層；選中的顏色用 CSS 變數 --strip-on、小圖底色用 --strip-bg 調整。
 */
@Component({
  selector: 'app-kani-strip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ul #strip class="strip" [attr.aria-label]="kind() === 'expr' ? '卡尼的表情' : '卡尼的動作'">
      @if (kind() === 'expr') {
        @for (it of doc().expressions; track it.key) {
          <li>
            <button type="button" [attr.aria-pressed]="selected() === it.key" (click)="choose.emit({ key: it.key })">
              <img [src]="img + 'expr_' + it.key + '.webp'" alt="" loading="lazy" decoding="async" />{{ it.label }}
            </button>
          </li>
        }
      } @else {
        <li>
          <button type="button" [attr.aria-pressed]="selected() === 'idle'" (click)="choose.emit({ key: 'idle' })">
            <img [src]="img + 'turnaround_front.webp'" alt="" class="full" loading="lazy" decoding="async" />站好
          </button>
        </li>
        @for (it of doc().poses; track it.key) {
          <li>
            <button type="button" [attr.aria-pressed]="selected() === it.key" (click)="choose.emit({ key: it.key, expression: it.expression })">
              <img [src]="img + 'pose_' + it.key + '.webp'" alt="" class="full" loading="lazy" decoding="async" />{{ it.label }}
            </button>
          </li>
        }
      }
    </ul>
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    .strip {
      position: relative; /* offsetLeft 以這一列為準 */
      display: flex;
      gap: 8px;
      padding: 2px 16px;
      overflow-x: auto;
      pointer-events: auto;
      scrollbar-width: none;
    }
    button {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 3px;
      width: 66px;
      font-size: 12px;
      font-weight: 700;
      white-space: nowrap;
    }
    img {
      width: 58px;
      height: 58px;
      border: 2px solid transparent;
      border-radius: 12px;
      background: var(--strip-bg, rgba(255, 252, 245, 0.92));
      object-fit: cover;
    }
    img.full {
      object-position: 50% 10%;
    }
    [aria-pressed='true'] {
      color: var(--strip-on, #f8cd80);
    }
    [aria-pressed='true'] img {
      border-color: var(--strip-on, #f8cd80);
    }
  `,
})
export class KaniStrip {
  readonly doc = input.required<KaniDoc>();
  readonly kind = input.required<KaniKind>();
  /** 目前選中的 key（動作沒選時是 'idle'） */
  readonly selected = input<string>();
  readonly choose = output<KaniChoice>();
  protected readonly img = 'assets/kani/img/';
  private readonly strip = viewChild.required<ElementRef<HTMLElement>>('strip');

  constructor() {
    // 選中的那張不在畫面內（剛打開、換類別、用滑動換圖）時捲到看得到
    afterRenderEffect(() => {
      this.kind();
      this.selected();
      const ul = this.strip().nativeElement;
      const li = ul.querySelector('[aria-pressed="true"]')?.closest('li');
      if (!li) return;
      const hidden = li.offsetLeft < ul.scrollLeft || li.offsetLeft + li.offsetWidth > ul.scrollLeft + ul.clientWidth;
      if (hidden) ul.scrollLeft = li.offsetLeft - (ul.clientWidth - li.offsetWidth) / 2;
    });
  }
}
