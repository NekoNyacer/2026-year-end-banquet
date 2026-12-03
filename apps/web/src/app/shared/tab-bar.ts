import { afterRenderEffect, ChangeDetectionStrategy, Component, CUSTOM_ELEMENTS_SCHEMA, ElementRef, inject } from '@angular/core';
import { TabNav, type TabKey } from './tab-nav';

// Lucian Icons v2.0.13（MIT）：每個 module 會註冊 <lucian-ID> 自訂元素，runtime.js 由它們共用。
import '../../vendor/lucian-icons/calendar.js';
import '../../vendor/lucian-icons/grid.js';
import '../../vendor/lucian-icons/star.js';
import '../../vendor/lucian-icons/trophy.js';
import '../../vendor/lucian-icons/utensils.js';

/** 對應 `<lucian-ICON>` 元素；新增圖示時要在上面 import 並在 template 的 @switch 加一格。 */
type TabIcon = 'calendar' | 'utensils' | 'star' | 'trophy' | 'grid';

interface Tab {
  key: TabKey;
  label: string;
  path: string;
  icon: TabIcon;
}

const TABS: Tab[] = [
  { key: 'schedule', label: '節目表', path: '/schedule', icon: 'calendar' },
  { key: 'menu', label: '菜單', path: '/menu', icon: 'utensils' },
  { key: 'map', label: '主舞台', path: '/map', icon: 'star' },
  { key: 'winners', label: '得獎名單', path: '/winners', icon: 'trophy' },
  { key: 'seats', label: '座位表', path: '/seats', icon: 'grid' },
];

/** 播放分頁連結裡 Lucian 圖示的動畫（已在播或使用者開了減少動態時，圖示自己會略過） */
function playTabIcon(tab: Element | null): void {
  const icon = Array.from(tab?.children ?? []).find((el) => el.localName.startsWith('lucian-')) as
    | (Element & { play?: () => boolean })
    | undefined;
  icon?.play?.();
}

/**
 * 底部導覽列：DaisyUI `dock`（Figma 元件：5 格版本；第 5 格原為「互動」＝賓果，現為座位表，
 * 賓果入口改放在主舞台頁內，賓果頁的導覽列標示為主舞台）。
 * dock 預設 position: fixed；這裡是 TabsShell 的 flex 子項，用 `static` 取消固定定位。
 * 導覽列常駐在 TabsShell（不屬於任何一頁），換頁時不會被銷毀重建，也不會跟著頁面一起轉場。
 *
 * 圖示是 Lucian Icons 的動畫自訂元素：線條跟著 `currentColor`（選中時變金色），
 * 面與細節用圖示自己的顏色。導覽列是深藍底，所以 nav 宣告 `color-scheme: dark`，
 * 讓圖示的面切換成深色版本。圖示為裝飾性，無障礙名稱由文字標籤提供。
 */
@Component({
  selector: 'app-tab-bar',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="dock dock-lg static bg-neutral text-neutral-content" aria-label="主要導覽">
      @for (t of tabs; track t.key) {
        <a
          [attr.href]="t.path"
          [class.dock-active]="t.key === tabNav.active()"
          [class.text-gold-bright]="t.key === tabNav.active()"
          [attr.aria-current]="t.key === tabNav.active() ? 'page' : null"
          (click)="onTabClick($event, t.key)"
        >
          @switch (t.icon) {
            @case ('calendar') {
              <lucian-calendar size="26" />
            }
            @case ('utensils') {
              <lucian-utensils size="26" />
            }
            @case ('star') {
              <lucian-star size="26" [attr.state]="t.key === tabNav.active() ? 'on' : 'off'" />
            }
            @case ('trophy') {
              <lucian-trophy size="26" />
            }
            @case ('grid') {
              <lucian-grid size="26" />
            }
          }
          <span class="dock-label text-[13px]" [class.font-bold]="t.key === tabNav.active()">{{ t.label }}</span>
        </a>
      }
    </nav>
  `,
  styles: `
    :host {
      display: block;
    }
    nav {
      color-scheme: dark;
    }
  `,
})
export class TabBar {
  protected readonly tabNav = inject(TabNav);
  protected readonly tabs = TABS;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    // 選中的分頁一換（點擊、瀏覽器上一頁、程式導覽）就讓新選中的圖示播一次；導覽列剛出現時（例如從大門進來）也會播。
    // 「點了哪個分頁、哪個圖示就動」在滑鼠、觸控、鍵盤都看得到。圖示已經在播時自己會略過，所以和 onTabClick 不會重複。
    afterRenderEffect(() => {
      this.tabNav.active();
      playTabIcon(this.host.nativeElement.querySelector('a[aria-current="page"]'));
    });
  }

  /** 點下去立刻讓該圖示播一次（包含點到已選中的分頁，那種情況不會換頁），再交給 TabNav 換頁 */
  protected onTabClick(event: MouseEvent, key: TabKey): void {
    playTabIcon(event.currentTarget as Element);
    this.tabNav.link(event, key);
  }
}
