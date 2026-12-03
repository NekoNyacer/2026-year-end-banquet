import { describe, expect, it } from 'vitest';
import { cardFor, drawnNumbers, latestStage, normalizeBingo, seededRng } from './bingo-static';
import { buildRoster, lookupSeat, normalizeEmpId } from './roster';

describe('cardFor（員工編號 → 賓果卡）', () => {
  it('同一個編號、同一個 salt 永遠是同一張卡', () => {
    expect(cardFor('000001', 's')).toEqual(cardFor('000001', 's'));
  });

  it('編號正規化後相同就是同一張（全形、空白、大小寫）', () => {
    expect(cardFor(' ａ００１ ', 's')).toEqual(cardFor('A001', 's'));
    expect(cardFor('a001', 's')).toEqual(cardFor('A001', 's'));
  });

  it('不同編號、不同 salt 會是不同的卡', () => {
    expect(cardFor('000001', 's')).not.toEqual(cardFor('000002', 's'));
    expect(cardFor('000001', 's1')).not.toEqual(cardFor('000001', 's2'));
  });

  it('每張卡：25 格、中央免費、每欄號碼在範圍內且不重複', () => {
    for (let n = 1; n <= 300; n++) {
      const card = cardFor(String(n).padStart(6, '0'), 'test');
      expect(card).toHaveLength(25);
      expect(card[12]).toBe(0);
      const nums = card.filter((_, i) => i !== 12);
      expect(new Set(nums).size).toBe(24);
      card.forEach((v, i) => {
        if (i === 12) return;
        const col = i % 5;
        expect(v).toBeGreaterThanOrEqual(col * 15 + 1);
        expect(v).toBeLessThanOrEqual(col * 15 + 15);
      });
    }
  });
});

describe('seededRng', () => {
  it('同字串同序列，且落在 [0, max)', () => {
    const a = seededRng('x');
    const b = seededRng('x');
    for (let i = 0; i < 50; i++) {
      const v = a.int(15);
      expect(v).toBe(b.int(15));
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(15);
    }
  });
});

describe('normalizeBingo', () => {
  it('取出各階段號碼，略過不合法與重複的號碼', () => {
    const doc = normalizeBingo({
      linesRequired: 2,
      stages: [
        { id: 'a', title: 'A', numbers: [1, 2, 99, 0, 2.5, 'x', 3] },
        { id: 'b', title: 'B', numbers: [3, 4] },
      ],
    });
    expect(doc.linesRequired).toBe(2);
    expect(doc.stages.map((s) => s.numbers)).toEqual([[1, 2, 3], [4]]);
    expect(drawnNumbers(doc)).toEqual([1, 2, 3, 4]);
  });

  it('壞資料回傳預設值，不丟例外', () => {
    expect(normalizeBingo(null).stages).toEqual([]);
    expect(normalizeBingo({ linesRequired: 99, stages: 'x' }).linesRequired).toBe(1);
  });

  it('latestStage 跳過還沒開號的階段', () => {
    const doc = normalizeBingo({ stages: [{ id: 'a', title: 'A', numbers: [1] }, { id: 'b', title: 'B', numbers: [] }] });
    expect(latestStage(doc)?.id).toBe('a');
    expect(latestStage(normalizeBingo({ stages: [] }))).toBeNull();
  });
});

describe('roster', () => {
  const roster = buildRoster({
    seatsPerTable: 8,
    employees: [
      { id: '000001', table: 3, seat: 5 },
      { id: 'a002', table: 4, seat: 1 },
      { id: '', table: 1, seat: 1 },
      { id: '000009', table: 0, seat: 1 },
      null,
    ],
  });

  it('壞資料列略過，其餘照常查詢', () => {
    expect(roster.doc.employees).toHaveLength(2);
    expect(roster.doc.seatsPerTable).toBe(8);
    expect(lookupSeat(roster, '000001')).toEqual({ table: 3, seat: 5 });
  });

  it('查詢會先正規化，前導零不能省', () => {
    expect(lookupSeat(roster, ' Ａ００２ ')).toEqual({ table: 4, seat: 1 });
    expect(lookupSeat(roster, '1')).toBeNull();
    expect(normalizeEmpId('　ab 12 ')).toBe('AB12');
  });
});
