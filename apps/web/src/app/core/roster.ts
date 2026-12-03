/**
 * 員工名冊（assets/content/roster.json）：員工編號 → 桌次、座號。
 * 名冊是靜態檔，任何人都能下載；所以只放座位，不放姓名。
 * 員工編號一律當字串處理，保留前導零。
 */
export interface RosterEntry {
  id: string;
  table: number;
  seat: number;
}

export interface RosterDoc {
  updatedAt?: string;
  /** 示範資料（模擬名冊）；登入頁會顯示 hint */
  demo?: boolean;
  /** 登入頁輸入框下方的提示（示範名冊用來說明可輸入的編號範圍） */
  hint?: string;
  /** 每桌座位數（座位圖用） */
  seatsPerTable: number;
  employees: RosterEntry[];
}

export interface Seat {
  table: number;
  seat: number;
}

export interface RosterIndex {
  doc: RosterDoc;
  byId: ReadonlyMap<string, Seat>;
}

/** 全形英數轉半形、去空白、轉大寫 */
export function normalizeEmpId(raw: string): string {
  return raw
    .replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\s+/g, '')
    .toUpperCase();
}

const posInt = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);

/** 防禦性解析：壞掉的列略過，不讓單筆壞資料拖垮整份名冊 */
export function buildRoster(raw: unknown): RosterIndex {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const list = Array.isArray(o['employees']) ? (o['employees'] as unknown[]) : [];
  const byId = new Map<string, Seat>();
  const employees: RosterEntry[] = [];
  for (const row of list) {
    const r = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;
    const id = typeof r['id'] === 'string' || typeof r['id'] === 'number' ? normalizeEmpId(String(r['id'])) : '';
    const table = posInt(r['table']);
    const seat = posInt(r['seat']);
    if (!id || table === null || seat === null) continue;
    byId.set(id, { table, seat });
    employees.push({ id, table, seat });
  }
  const doc: RosterDoc = {
    updatedAt: typeof o['updatedAt'] === 'string' ? o['updatedAt'] : undefined,
    demo: o['demo'] === true,
    hint: typeof o['hint'] === 'string' ? o['hint'] : undefined,
    seatsPerTable: posInt(o['seatsPerTable']) ?? 10,
    employees,
  };
  return { doc, byId };
}

/** 查座位；找不到回傳 null。輸入會先正規化（全形、空白、大小寫） */
export function lookupSeat(roster: RosterIndex, empId: string): Seat | null {
  return roster.byId.get(normalizeEmpId(empId)) ?? null;
}
