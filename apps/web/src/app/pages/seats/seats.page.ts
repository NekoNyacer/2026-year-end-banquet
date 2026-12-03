import { ChangeDetectionStrategy, Component } from '@angular/core';
import { IonContent, IonHeader } from '@ionic/angular';
import { PageHeader } from '../../shared/page-header';

/** 座位表（placeholder）：版面與資料來源待定，目前只示意頁面位置與樣式 */
@Component({
  selector: 'app-seats-page',
  imports: [IonHeader, IonContent, PageHeader],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-header class="ion-no-border">
      <app-page-header title="座位表" kicker="SEATING" art="assets/img/signpost.png" />
    </ion-header>

    <ion-content>
      <main class="page-pad flex flex-col gap-3.5">
        <section class="placeholder flex flex-col items-center gap-3 rounded-box px-5 py-9 text-center">
          <div class="grid grid-cols-3 gap-3" aria-hidden="true">
            @for (n of tables; track n) {
              <span class="grid size-14 place-items-center rounded-full bg-base-300 text-lg font-black text-muted">{{ n }}</span>
            }
          </div>
          <span class="badge border-0 bg-base-300 font-bold">籌備中</span>
          <p class="text-2xl font-black">座位表即將公開</p>
          <p class="text-[15px] text-muted">桌次與座位安排確定後，會公布在這裡。</p>
        </section>
        <p class="fine-print">此頁為示意，內容待主辦單位提供。</p>
      </main>
    </ion-content>
  `,
  styles: `
    .placeholder {
      border: 2px dashed #b9a98f;
    }
  `,
})
export class SeatsPage {
  /** 示意用的桌號圓點，之後換成真實資料 */
  protected readonly tables = [1, 2, 3, 4, 5, 6];
}
