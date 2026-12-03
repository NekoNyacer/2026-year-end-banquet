import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { IonContent, IonHeader } from '@ionic/angular';
import { loadContent, type MenuDoc } from '../../core/content';
import { taipeiDateString, taipeiTime } from '../../core/time';
import { PageHeader } from '../../shared/page-header';

@Component({
  selector: 'app-menu-page',
  imports: [IonHeader, IonContent, PageHeader],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ion-header class="ion-no-border">
      <app-page-header title="桌菜菜單" kicker="MENU" art="assets/img/balloon.png"  />
    </ion-header>

    <ion-content>
      <main class="page-pad flex flex-col gap-3.5">
        @if (error()) {
          <div role="alert" class="alert alert-error alert-soft">菜單暫時無法載入，請稍後再試。</div>
        } @else if (doc(); as d) {
          @if (d.note) {
            <p class="rounded-box bg-base-300 px-3.5 py-3 text-[15px] font-medium">{{ d.note }}</p>
          }
          <div class="flex flex-wrap gap-2" role="group" aria-label="依地區篩選">
            @for (r of regions; track r) {
              <button
                type="button"
                class="btn btn-sm h-9 min-h-9 rounded-full px-4 text-[15px]"
                [class.btn-neutral]="region() === r"
                [class.bg-base-100]="region() !== r"
                [attr.aria-pressed]="region() === r"
                (click)="toggleRegion(r)"
              >
                {{ r }}
              </button>
            }
          </div>
          <ol class="card card-border card-line bg-base-100 px-4 py-1" aria-live="polite">
            @for (dish of visibleDishes(); track dish.order; let i = $index) {
              <li class="flex items-start gap-4 py-3.5" [class.border-t]="i > 0" [class.border-line]="i > 0">
                <span
                  class="grid size-9 shrink-0 place-items-center rounded-full bg-neutral text-base font-black text-neutral-content"
                  aria-label="第 {{ dish.order }} 道"
                  >{{ dish.order }}</span
                >
                <span class="flex-1">
                  <span class="block text-lg font-bold">{{ dish.name }}</span>
                  @if (dish.desc) {
                    <span class="block text-[15px] text-muted">{{ dish.desc }}</span>
                  }
                  @if (dish.tags?.length) {
                    <span class="mt-1.5 flex flex-wrap gap-1.5">
                      @for (tag of dish.tags; track tag) {
                        <span class="badge badge-sm border-0 bg-base-300 font-bold">{{ tag }}</span>
                      }
                    </span>
                  }
                </span>
              </li>
            } @empty {
              <li class="py-6 text-center text-muted">{{ region() }}目前沒有菜色資料</li>
            }
          </ol>
          @if (updated()) {
            <p class="fine-print">資料更新：{{ updated() }}</p>
          }
        } @else {
          <div class="flex justify-center py-10"><span class="loading loading-dots loading-lg text-secondary"></span></div>
        }
      </main>
    </ion-content>
  `,
})
export class MenuPage {
  protected readonly doc = signal<MenuDoc | null>(null);
  protected readonly error = signal(false);
  protected readonly regions = ['台北', '台中', '高雄'] as const;
  /** 目前選取的地區；空字串＝不篩選 */
  protected readonly region = signal('');
  protected readonly dishes = computed(() => (this.doc()?.dishes ?? []).slice().sort((a, b) => a.order - b.order));
  protected readonly visibleDishes = computed(() => {
    const r = this.region();
    return r ? this.dishes().filter((d) => d.region === r) : this.dishes();
  });
  protected readonly updated = computed(() => {
    const u = this.doc()?.updatedAt;
    const ms = u ? Date.parse(u) : NaN;
    return Number.isFinite(ms) ? `${taipeiDateString(ms)} ${taipeiTime(ms)}` : '';
  });

  /** 再點一次已選取的地區即取消篩選 */
  protected toggleRegion(r: string): void {
    this.region.update((cur) => (cur === r ? '' : r));
  }

  constructor() {
    loadContent<MenuDoc>('menu')
      .then((d) => this.doc.set(d))
      .catch(() => this.error.set(true));
  }
}
