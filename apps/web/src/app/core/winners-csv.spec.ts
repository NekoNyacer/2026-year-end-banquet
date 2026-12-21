import { describe, expect, it } from 'vitest';
import { CSV_MAX_ROWS, checkWinnersCsv, csvCell, decodeCsvBytes, publishedEmpIds, winnersToCsv } from './winners-csv';
import { normalizeWinners } from './winners';

const HEADER = '獎項,姓名,員工編號';
/** 「獎項,姓名,員工編號\r\n普獎,範例姓名,000123\r\n」的 Big5 編碼 */
const BIG5_BYTES = new Uint8Array([
  188, 250, 182, 181, 44, 169, 109, 166, 87, 44, 173, 251, 164, 117, 189, 115, 184, 185, 13, 10, 180, 182, 188, 250, 44, 189, 100, 168,
  210, 169, 109, 166, 87, 44, 48, 48, 48, 49, 50, 51, 13, 10,
]);

describe('decodeCsvBytes 編碼偵測', () => {
  it('UTF-8（含 BOM）', () => {
    const bytes = new TextEncoder().encode(`﻿${HEADER}\n普獎,範例姓名,000123\n`);
    const r = decodeCsvBytes(bytes);
    expect(r).toMatchObject({ ok: true, encoding: 'UTF-8' });
    if (r.ok) expect(r.text.startsWith(HEADER)).toBe(true);
  });

  it('Big5（台灣 Excel 預設）', () => {
    const r = decodeCsvBytes(BIG5_BYTES);
    expect(r).toMatchObject({ ok: true, encoding: 'Big5' });
    if (r.ok) expect(r.text).toContain('範例姓名');
  });

  it('無法辨識時拒絕並提示另存 UTF-8', () => {
    const r = decodeCsvBytes(new Uint8Array([0xff, 0xfe, 0x80, 0x81, 0xff]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('UTF-8');
  });
});

describe('checkWinnersCsv 驗證', () => {
  it('正確檔案：保留員工編號前導零', () => {
    const c = checkWinnersCsv(`${HEADER}\n普獎,範例姓名 A,00000123\n頭獎,"範例, 姓名 B",00004512\n`);
    expect(c.fileErrors).toEqual([]);
    expect(c.errorCount).toBe(0);
    expect(c.rows.map((r) => r.empId)).toEqual(['00000123', '00004512']);
    expect(c.rows[1]!.name).toBe('範例, 姓名 B');
    expect(c.rows[0]!.line).toBe(2);
  });

  it('員工編號不足 8 碼時阻擋發布', () => {
    const c = checkWinnersCsv(`${HEADER}\n普獎,範例姓名,000123\n`);
    expect(c.rows[0]!.messages).toContain('員工編號須為 8 碼數字');
    expect(c.errorCount).toBe(1);
  });

  it('表頭錯誤阻擋發布', () => {
    expect(checkWinnersCsv('prize,name,id\n普獎,A,1\n').fileErrors[0]).toContain('表頭');
  });

  it('缺欄位、空白欄位為錯誤', () => {
    const c = checkWinnersCsv(`${HEADER}\n普獎,範例姓名\n普獎,,00000001\n普獎,範例,00000002,多的\n`);
    expect(c.rows.map((r) => r.status)).toEqual(['error', 'error', 'error']);
    expect(c.rows[0]!.messages).toContain('缺少欄位');
    expect(c.rows[1]!.messages).toContain('有欄位空白');
    expect(c.errorCount).toBe(3);
  });

  it(`超過 ${CSV_MAX_ROWS} 列阻擋發布`, () => {
    const body = Array.from({ length: CSV_MAX_ROWS + 1 }, (_, i) => `普獎,範例${i},${String(i).padStart(8, '0')}`).join('\n');
    expect(checkWinnersCsv(`${HEADER}\n${body}`).fileErrors.some((e) => e.includes('2,000'))).toBe(true);
  });

  it('同檔重複與已發布員工編號為警告', () => {
    const published = publishedEmpIds(
      normalizeWinners({ batches: [{ batchId: 'b1', title: '第 1 輪', rows: [{ prize: '普獎', name: 'X', empId: '012205' }] }] }),
    );
    const c = checkWinnersCsv(`${HEADER}\n普獎,範例 A,00000001\n普獎,範例 B,00000001\n普獎,範例 C,00012205\n`, published);
    expect(c.rows.map((r) => r.status)).toEqual(['warn', 'warn', 'warn']);
    expect(c.rows[1]!.messages[0]).toContain('同第 2 列');
    expect(c.rows[2]!.messages[0]).toContain('第 1 輪');
    expect(c.errorCount).toBe(0);
    expect(c.warnCount).toBe(3);
  });

  it('空檔案', () => {
    expect(checkWinnersCsv(`${HEADER}\n`).fileErrors).toContain('檔案沒有資料列');
  });
});

describe('匯出 CSV', () => {
  it('含 BOM、保留前導零、防公式注入', () => {
    const doc = normalizeWinners({
      batches: [{ batchId: 'b1', title: '第 1 輪', publishedAt: '2027-01-15T19:05:00+08:00', rows: [{ prize: '普獎', name: '=CMD()', empId: '00000123' }] }],
    });
    const csv = winnersToCsv(doc);
    expect(csv.startsWith('﻿批次,')).toBe(true);
    expect(csv).toContain("'=CMD()");
    expect(csv).toContain(',00000123');
    expect(csv).toContain('2027-01-15 19:05:00');
  });

  it('csvCell 跳脫', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('+1')).toBe("'+1");
  });
});
