import { BINGO_COL_SIZE, CARD_SIZE, FREE_CELL_INDEX, FREE_CELL_VALUE } from '@yearend/shared';
import type { Rng } from './types';

/** 從 [0, n) 中取 k 個不重複整數（部分 Fisher–Yates） */
export function sample(rng: Rng, n: number, k: number): number[] {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = 0; i < k; i++) {
    const j = i + rng.int(n - i);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a.slice(0, k);
}

export function shuffle<T>(rng: Rng, items: readonly T[]): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** 產生一張 5×5 卡片（row-major，中央為 0）；第 c 欄取 c*15+1 … c*15+15 */
export function generateCard(rng: Rng): number[] {
  const cells = new Array<number>(CARD_SIZE * CARD_SIZE).fill(0);
  for (let c = 0; c < CARD_SIZE; c++) {
    const picks = sample(rng, BINGO_COL_SIZE, CARD_SIZE);
    for (let r = 0; r < CARD_SIZE; r++) {
      cells[r * CARD_SIZE + c] = c * BINGO_COL_SIZE + picks[r]! + 1;
    }
  }
  cells[FREE_CELL_INDEX] = FREE_CELL_VALUE;
  return cells;
}

/** 12 條線：5 橫、5 直、2 斜，以格子 index 表示 */
export const LINES: readonly (readonly number[])[] = (() => {
  const lines: number[][] = [];
  for (let r = 0; r < CARD_SIZE; r++) lines.push(Array.from({ length: CARD_SIZE }, (_, c) => r * CARD_SIZE + c));
  for (let c = 0; c < CARD_SIZE; c++) lines.push(Array.from({ length: CARD_SIZE }, (_, r) => r * CARD_SIZE + c));
  lines.push(Array.from({ length: CARD_SIZE }, (_, i) => i * CARD_SIZE + i));
  lines.push(Array.from({ length: CARD_SIZE }, (_, i) => i * CARD_SIZE + (CARD_SIZE - 1 - i)));
  return lines;
})();

export function isMarked(card: readonly number[], index: number, drawn: ReadonlySet<number>): boolean {
  return index === FREE_CELL_INDEX || drawn.has(card[index]!);
}

/** 已完成的線數 */
export function countLines(card: readonly number[], drawn: ReadonlySet<number>): number {
  let n = 0;
  for (const line of LINES) if (line.every((i) => isMarked(card, i, drawn))) n++;
  return n;
}
