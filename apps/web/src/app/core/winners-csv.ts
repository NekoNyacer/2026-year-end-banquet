import Papa from 'papaparse';
import { isValidEmpId, normalizeEmpId } from './roster';
import { taipeiDateString, taipeiTime } from './time';
import type { WinnerRow, WinnersDoc } from './winners';

/** CSV 規格（規格 §5.6） */
export const CSV_HEADER = ['獎項', '姓名', '員工編號'] as const;
export const CSV_MAX_ROWS = 2000;

export type CsvEncoding = 'UTF-8' | 'Big5';

export type DecodeResult = { ok: true; text: string; encoding: CsvEncoding } | { ok: false; error: string };

/**
 * 編碼偵測：先以 UTF-8 解碼（去除 BOM）；出現替代字元 � 則改用 Big5 重試；仍亂碼則拒絕。
 * 台灣 Windows Excel 預設匯出常為 Big5。
 */
export function decodeCsvBytes(buf: ArrayBuffer | Uint8Array): DecodeResult {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const utf8 = new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
  if (!utf8.includes('�')) return { ok: true, text: utf8, encoding: 'UTF-8' };
  try {
    const big5 = new TextDecoder('big5').decode(bytes);
    if (!big5.includes('�')) return { ok: true, text: big5, encoding: 'Big5' };
  } catch {
    /* 環境不支援 big5 */
  }
  return { ok: false, error: '無法辨識檔案編碼（出現亂碼）。請在 Excel 用「另存新檔 → CSV UTF-8（逗號分隔）」後重新上傳。' };
}

export interface CsvRow extends WinnerRow {
  /** 檔案中的列號（表頭為第 1 列） */
  line: number;
  status: 'ok' | 'warn' | 'error';
  messages: string[];
}

export interface CsvCheck {
  rows: CsvRow[];
  /** 檔案層級的錯誤（表頭不符、超過列數等），有則整份不可發布 */
  fileErrors: string[];
  errorCount: number;
  warnCount: number;
}

/**
 * 解析並驗證得獎名單 CSV。
 * - 錯誤（阻擋發布）：表頭不符、缺欄位、任一欄為空、超過 2,000 列
 * - 警告（需勾選確認）：同檔內員工編號重複、員工編號已存在於已發布名單
 * 員工編號一律當文字，保留前導零。
 *
 * @param published 已發布名單中的員工編號 → 所在批次標題
 */
export function checkWinnersCsv(text: string, published: ReadonlyMap<string, string> = new Map()): CsvCheck {
  const parsed = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' });
  const data = parsed.data;
  const fileErrors: string[] = [];
  const header = (data[0] ?? []).map((h) => h.replace(/^﻿/, '').trim());
  if (header.length < 3 || CSV_HEADER.some((h, i) => header[i] !== h)) {
    fileErrors.push(`表頭須為「${CSV_HEADER.join(',')}」，目前是「${header.join(',') || '（空白）'}」`);
  }
  const body = data.slice(1);
  if (body.length === 0) fileErrors.push('檔案沒有資料列');
  if (body.length > CSV_MAX_ROWS) fileErrors.push(`單檔最多 ${CSV_MAX_ROWS.toLocaleString()} 列，這個檔案有 ${body.length.toLocaleString()} 列`);

  const rows: CsvRow[] = body.map((cells, i) => {
    const [prize = '', name = '', rawId = ''] = cells.map((c) => (c ?? '').trim());
    const empId = normalizeEmpId(rawId);
    const row: CsvRow = { line: i + 2, prize, name, empId, status: 'ok', messages: [] };
    if (cells.length < 3) row.messages.push('缺少欄位');
    else if (!prize || !name || !empId) row.messages.push('有欄位空白');
    else if (cells.slice(3).some((c) => c.trim() !== '')) row.messages.push('欄位過多');
    else if (!isValidEmpId(empId)) row.messages.push('員工編號須為 8 碼數字');
    if (row.messages.length) row.status = 'error';
    return row;
  });

  const seen = new Map<string, number>();
  for (const r of rows) {
    if (!isValidEmpId(r.empId)) continue;
    const first = seen.get(r.empId);
    if (first !== undefined) {
      addWarn(r, `員工編號重複（同第 ${first} 列）`);
      const firstRow = rows.find((x) => x.line === first);
      if (firstRow && !firstRow.messages.some((m) => m.startsWith('員工編號重複'))) addWarn(firstRow, '員工編號重複');
    } else {
      seen.set(r.empId, r.line);
    }
    const batch = published.get(r.empId);
    if (batch) addWarn(r, `員工編號已在「${batch}」發布過`);
  }

  return {
    rows,
    fileErrors,
    errorCount: rows.filter((r) => r.status === 'error').length,
    warnCount: rows.filter((r) => r.status === 'warn').length,
  };
}

function addWarn(r: CsvRow, msg: string): void {
  r.messages.push(msg);
  if (r.status === 'ok') r.status = 'warn';
}

/** 已發布名單中的員工編號 → 批次標題 */
export function publishedEmpIds(doc: WinnersDoc): Map<string, string> {
  const m = new Map<string, string>();
  for (const b of doc.batches) for (const r of b.rows) if (!m.has(r.empId)) m.set(r.empId, b.title);
  return m;
}

/** CSV 欄位跳脫，開頭為 = + - @ 的值加單引號防公式注入 */
export function csvCell(v: string): string {
  let s = v;
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 匯出全部已發布名單（UTF-8 含 BOM，便於 Excel 開啟） */
export function winnersToCsv(doc: WinnersDoc): string {
  const lines = [['批次', '發布時間(UTC+8)', '獎項', '姓名', '員工編號']];
  for (const b of doc.batches) {
    const t = b.publishedAtMs ? `${taipeiDateString(b.publishedAtMs)} ${taipeiTime(b.publishedAtMs, true)}` : '';
    for (const r of b.rows) lines.push([b.title, t, r.prize, r.name, r.empId]);
  }
  return '﻿' + lines.map((l) => l.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/** 下載 CSV 範本（UTF-8 含 BOM；範例資料為明顯假資料） */
export function csvTemplate(): string {
  return '﻿' + [CSV_HEADER.join(','), '普獎,範例姓名 A,00000123', '普獎,範例姓名 B,00004512'].join('\r\n') + '\r\n';
}

export function downloadText(filename: string, text: string, type = 'text/csv;charset=utf-8'): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
