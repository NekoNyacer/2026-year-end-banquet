import { readEmpId } from './roster';

/**
 * 中獎名單資料模型（Firestore：winners_published/current，規格 §6）與純函式工具。
 * 員工編號一律當字串處理，保留前導零。
 */
export interface WinnerRow {
  prize: string;
  name: string;
  empId: string;
}

export interface WinnerBatch {
  batchId: string;
  title: string;
  /** epoch ms；無法解析時為 null */
  publishedAtMs: number | null;
  rows: WinnerRow[];
}

export interface WinnersDoc {
  version: number;
  publishedAtMs: number | null;
  batches: WinnerBatch[];
}

export const EMPTY_WINNERS: WinnersDoc = { version: 0, publishedAtMs: null, batches: [] };

/** 常見獎項的排序；其餘依第一次出現的順序排在後面 */
const PRIZE_ORDER = [
  '王志峰資深副總特別獎', 
  '王志峰資深副總特別獎', 
  '王堯德副總經理特別獎',
  '杜昶穎副總經理特別獎',
  '陳衍文副總經理特別獎',
  '王富民副總經理特別獎',
  '曹昌禮副總經理特別獎',
  '蔡宗憲副董事長特別獎',
  '蔡宗翰副董事長特別獎',
  '頭獎','貳獎','參獎', 
  '協理特別獎','肆獎','伍獎',
  'ESG特別獎',
  '數大就是美獎',
  '量大就是賺獎',
  '竟然還有獎',
];

/** 把 Firestore Timestamp、ISO 字串、數字或 {seconds} 轉成 epoch ms */
export function toMillis(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const ms = Date.parse(v);
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof v === 'object') {
    const o = v as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof o.toMillis === 'function') return o.toMillis();
    if (typeof o.seconds === 'number') return o.seconds * 1000 + Math.floor((o.nanoseconds ?? 0) / 1e6);
  }
  return null;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

/** 防禦性解析：欄位缺漏或型別不符時給預設值，不讓單一壞資料讓整頁掛掉 */
export function normalizeWinners(raw: unknown): WinnersDoc {
  if (!raw || typeof raw !== 'object') return EMPTY_WINNERS;
  const r = raw as Record<string, unknown>;
  const batchesRaw = Array.isArray(r['batches']) ? (r['batches'] as unknown[]) : [];
  const batches: WinnerBatch[] = batchesRaw.map((b, i) => {
    const o = (b && typeof b === 'object' ? b : {}) as Record<string, unknown>;
    const rowsRaw = Array.isArray(o['rows']) ? (o['rows'] as unknown[]) : [];
    return {
      batchId: str(o['batchId']) || `batch-${i}`,
      title: str(o['title']) || `第 ${i + 1} 批`,
      publishedAtMs: toMillis(o['publishedAt']),
      rows: rowsRaw.map((row) => {
        const x = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;
        return { prize: str(x['prize']).trim(), name: str(x['name']).trim(), empId: readEmpId(x['empId']) };
      }),
    };
  });
  return {
    version: typeof r['version'] === 'number' ? r['version'] : 0,
    publishedAtMs: toMillis(r['publishedAt']),
    batches,
  };
}

/** 依常見順序列出資料中出現過的獎項 */
export function prizeOptions(doc: WinnersDoc): string[] {
  const seen: string[] = [];
  for (const b of doc.batches) for (const r of b.rows) if (r.prize && !seen.includes(r.prize)) seen.push(r.prize);
  const rank = (p: string) => {
    const i = PRIZE_ORDER.indexOf(p);
    return i === -1 ? PRIZE_ORDER.length + seen.indexOf(p) : i;
  };
  return seen.sort((a, b) => rank(a) - rank(b));
}

/** 全形英數轉半形、去空白、轉小寫，用於搜尋比對 */
export function normalizeQuery(q: string): string {
  return q
    .replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\s+/g, '')
    .toLowerCase();
}

/**
 * 依姓名或員工編號（部分比對）與獎項過濾；最新的批次排在前面，沒有結果的批次移除。
 * prize 為空字串表示「全部」。
 */
export function filterWinners(doc: WinnersDoc, query: string, prize: string): WinnerBatch[] {
  const q = normalizeQuery(query);
  const out: WinnerBatch[] = [];
  const ordered = doc.batches
    .map((b, i) => ({ b, i }))
    .sort((x, y) => (y.b.publishedAtMs ?? 0) - (x.b.publishedAtMs ?? 0) || y.i - x.i)
    .map((x) => x.b);
  for (const b of ordered) {
    const rows = b.rows.filter(
      (r) =>
        (!prize || r.prize === prize) &&
        (!q || normalizeQuery(r.name).includes(q) || normalizeQuery(r.empId).includes(q)),
    );
    if (rows.length) out.push({ ...b, rows });
  }
  return out;
}
