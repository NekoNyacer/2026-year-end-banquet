import { describe, expect, it } from 'vitest';
import { CARD_CELLS, FREE_CELL_INDEX } from '@yearend/shared';
import { LINES, countLines, generateCard, sample, shuffle } from '../src/card';
import { seededRng } from './helpers';

describe('generateCard', () => {
  it('每欄號碼落在正確範圍、不重複、中央為免費格', () => {
    const rng = seededRng(42);
    for (let k = 0; k < 500; k++) {
      const card = generateCard(rng);
      expect(card).toHaveLength(CARD_CELLS);
      expect(card[FREE_CELL_INDEX]).toBe(0);
      const nonFree = card.filter((_, i) => i !== FREE_CELL_INDEX);
      expect(new Set(nonFree).size).toBe(24);
      card.forEach((n, i) => {
        if (i === FREE_CELL_INDEX) return;
        const col = i % 5;
        expect(n).toBeGreaterThanOrEqual(col * 15 + 1);
        expect(n).toBeLessThanOrEqual(col * 15 + 15);
      });
    }
  });

  it('sample / shuffle 不重複且保留元素', () => {
    const rng = seededRng(7);
    const s = sample(rng, 15, 5);
    expect(new Set(s).size).toBe(5);
    s.forEach((x) => expect(x).toBeLessThan(15));
    const items = Array.from({ length: 75 }, (_, i) => i + 1);
    expect(shuffle(rng, items).sort((a, b) => a - b)).toEqual(items);
  });
});

describe('countLines', () => {
  const card = Array.from({ length: 25 }, (_, i) => (i === 12 ? 0 : i + 100));
  const nums = (idx: number[]) => new Set(idx.map((i) => card[i]!));

  it('共有 12 條線', () => {
    expect(LINES).toHaveLength(12);
  });
  it('橫線', () => {
    expect(countLines(card, nums([0, 1, 2, 3, 4]))).toBe(1);
    expect(countLines(card, nums([0, 1, 2, 3]))).toBe(0);
  });
  it('直線', () => {
    expect(countLines(card, nums([4, 9, 14, 19, 24]))).toBe(1);
  });
  it('斜線與中央免費格', () => {
    expect(countLines(card, nums([0, 6, 18, 24]))).toBe(1);
    expect(countLines(card, nums([4, 8, 16, 20]))).toBe(1);
    // 中間橫列只需 4 個號碼
    expect(countLines(card, nums([10, 11, 13, 14]))).toBe(1);
  });
  it('多條線同時計算', () => {
    expect(countLines(card, nums([0, 1, 2, 3, 4, 5, 10, 15, 20]))).toBe(2);
    expect(countLines(card, nums([0, 6, 18, 24, 4, 8, 16, 20]))).toBe(2);
    const all = new Set(card.filter((n) => n !== 0));
    expect(countLines(card, all)).toBe(12);
  });
});
