import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { BINGO_COLUMNS, CARD_SIZE, FREE_CELL_INDEX } from '@yearend/shared';

/** 12 條線（5 橫、5 直、2 斜） */
const LINES: number[][] = (() => {
  const lines: number[][] = [];
  for (let r = 0; r < CARD_SIZE; r++) lines.push(Array.from({ length: CARD_SIZE }, (_, c) => r * CARD_SIZE + c));
  for (let c = 0; c < CARD_SIZE; c++) lines.push(Array.from({ length: CARD_SIZE }, (_, r) => r * CARD_SIZE + c));
  lines.push(Array.from({ length: CARD_SIZE }, (_, i) => i * CARD_SIZE + i));
  lines.push(Array.from({ length: CARD_SIZE }, (_, i) => i * CARD_SIZE + (CARD_SIZE - 1 - i)));
  return lines;
})();

/** 本機計算已連成的線（靜態版沒有伺服器，是否得獎由主持人當場核對） */
export function completedLines(card: readonly number[], drawn: ReadonlySet<number>): number[][] {
  const marked = (i: number) => i === FREE_CELL_INDEX || drawn.has(card[i]!);
  return LINES.filter((line) => line.every(marked));
}

@Component({
  selector: 'app-bingo-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="grid grid-cols-5 gap-1.5" role="grid" aria-label="我的賓果卡">
      @for (l of letters; track l) {
        <div class="grid h-9 place-items-center rounded-lg bg-neutral text-lg font-black text-gold-bright" role="columnheader">{{ l }}</div>
      }
      @for (n of card(); track $index; let i = $index) {
        <div
          role="gridcell"
          class="cell relative grid aspect-square place-items-center rounded-xl text-[22px] font-black tabular-nums"
          [class.cell-on]="isOn(i)"
          [class.cell-line]="inLine().has(i)"
          [class.cell-last]="n !== 0 && recentSet().has(n)"
          [attr.aria-label]="i === free ? '免費格' : (n + (isOn(i) ? '，已開出' : ''))"
        >
          @if (i === free) {
            <svg viewBox="0 0 24 24" class="size-8 fill-current" aria-hidden="true">
              <path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8L12 3.2Z" />
            </svg>
          } @else {
            {{ n }}
          }
        </div>
      }
    </div>
  `,
  styles: `
    .cell {
      background: var(--color-base-100);
      border: 1.5px solid var(--color-line);
      color: var(--color-base-content);
      transition: background 0.2s, color 0.2s, transform 0.2s;
    }
    .cell-on {
      background: var(--color-primary);
      border-color: var(--color-primary);
      color: #fff;
    }
    .cell-line {
      background: var(--color-accent);
      border-color: #e09b3d;
      color: var(--color-neutral);
    }
    .cell-last {
      animation: pop 0.9s ease-out 2;
      box-shadow: 0 0 0 3px var(--color-gold-bright);
    }
    @keyframes pop {
      40% {
        transform: scale(1.12);
      }
    }
  `,
})
export class BingoCard {
  readonly card = input.required<number[]>();
  readonly drawn = input.required<number[]>();
  /** 最新一個階段開出的號碼：卡上有的格子會閃一下 */
  readonly recent = input<number[]>([]);

  protected readonly letters = BINGO_COLUMNS;
  protected readonly free = FREE_CELL_INDEX;
  private readonly drawnSet = computed(() => new Set(this.drawn()));
  protected readonly recentSet = computed(() => new Set(this.recent()));
  protected readonly inLine = computed(() => new Set(completedLines(this.card(), this.drawnSet()).flat()));

  protected isOn(i: number): boolean {
    return i === FREE_CELL_INDEX || this.drawnSet().has(this.card()[i]!);
  }
}
