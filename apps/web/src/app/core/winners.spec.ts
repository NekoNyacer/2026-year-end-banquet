import { describe, expect, it } from 'vitest';
import { filterWinners, normalizeQuery, normalizeWinners, prizeOptions, toMillis } from './winners';

const doc = normalizeWinners({
  version: 3,
  publishedAt: { seconds: 1800000000, nanoseconds: 0 },
  batches: [
    {
      batchId: 'b1',
      title: '第 1 輪',
      publishedAt: '2027-01-15T19:05:00+08:00',
      rows: [
        { prize: '普獎', name: '範例甲', empId: '012205' },
        { prize: '普獎', name: '範例乙', empId: '003317' },
      ],
    },
    {
      batchId: 'b2',
      title: '第 2 輪',
      publishedAt: '2027-01-15T20:14:00+08:00',
      rows: [
        { prize: '二獎', name: '範例丙', empId: '004512' },
        { prize: '頭獎', name: '範例丁', empId: '000123' },
      ],
    },
  ],
});

describe('normalizeWinners', () => {
  it('解析時間與欄位', () => {
    expect(doc.version).toBe(3);
    expect(doc.publishedAtMs).toBe(1800000000000);
    expect(doc.batches[0]!.publishedAtMs).toBe(Date.parse('2027-01-15T11:05:00Z'));
  });

  it('壞資料不會讓頁面掛掉', () => {
    expect(normalizeWinners(null).batches).toEqual([]);
    const d = normalizeWinners({ batches: [null, { rows: [null, { empId: 123 }] }] });
    expect(d.batches).toHaveLength(2);
    expect(d.batches[1]!.rows[1]!.empId).toBe('00000123');
  });

  it('toMillis 支援 Timestamp 物件', () => {
    expect(toMillis({ toMillis: () => 42 })).toBe(42);
    expect(toMillis('not a date')).toBeNull();
  });
});

describe('搜尋與篩選', () => {
  it('最新批次在前', () => {
    expect(filterWinners(doc, '', '').map((b) => b.batchId)).toEqual(['b2', 'b1']);
  });

  it('依姓名或員工編號部分比對（含全形數字）', () => {
    expect(filterWinners(doc, '丙', '').flatMap((b) => b.rows.map((r) => r.name))).toEqual(['範例丙']);
    expect(filterWinners(doc, '００１２３', '').flatMap((b) => b.rows.map((r) => r.empId))).toEqual(['00000123']);
    expect(filterWinners(doc, '3317', '').flatMap((b) => b.rows.map((r) => r.empId))).toEqual(['00003317']);
  });

  it('依獎項篩選並移除空批次', () => {
    const r = filterWinners(doc, '', '普獎');
    expect(r.map((b) => b.batchId)).toEqual(['b1']);
    expect(filterWinners(doc, '不存在', '')).toEqual([]);
  });

  it('獎項選項依常見順序', () => {
    expect(prizeOptions(doc)).toEqual(['頭獎', '二獎', '普獎']);
  });

  it('normalizeQuery', () => {
    expect(normalizeQuery(' ＡＢ 12 ')).toBe('ab12');
  });
});
