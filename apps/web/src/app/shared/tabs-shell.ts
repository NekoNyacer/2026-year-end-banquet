import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { IonRouterOutlet } from '@ionic/angular';
import { TabBar } from './tab-bar';
import { TabNav } from './tab-nav';

/**
 * 大門與各分頁頁面的外殼：底部導覽列常駐在「頁面堆疊」之外，換分頁時只有內容區在轉場（同 Ionic 的 ion-tabs）。
 * 外層 outlet 會把這個元件當成一頁（加上 .ion-page：absolute + flex column），
 * 所以這裡只需要把內容區撐滿、導覽列固定在底部。導覽列只在分頁頁面顯示（大門不顯示）。
 */
@Component({
  selector: 'app-tabs-shell',
  imports: [IonRouterOutlet, TabBar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="tabs-inner"><ion-router-outlet /></div>
    @if (tabNav.active()) {
      <app-tab-bar />
    }
  `,
  styles: `
    .tabs-inner {
      position: relative;
      flex: 1;
      contain: layout size style;
    }
  `,
})
export class TabsShell {
  protected readonly tabNav = inject(TabNav);
}
