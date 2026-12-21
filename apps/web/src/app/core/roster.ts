/**
 * 員工名冊（assets/content/roster.json）：員工編號 → 桌次。
 * 名冊是靜態檔，任何人都能下載；所以只放桌次，不放姓名。
 * 員工編號一律當字串處理，保留前導零。
 */
export interface RosterEntry {
  id: string;
  table: number;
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
}

export interface RosterIndex {
  doc: RosterDoc;
  byId: ReadonlyMap<string, Seat>;
}

export const EMP_ID_LENGTH = 8;

/** 全形數字轉半形並去除空白，保留前導零。 */
export function normalizeEmpId(raw: string): string {
  return raw
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\s+/g, '');
}

export function isValidEmpId(id: string): boolean {
  return id.length === EMP_ID_LENGTH && /^\d+$/.test(id);
}

/** 讀取舊資料時補齊前導零。新的輸入一律驗證完整 8 碼。 */
export function readEmpId(raw: unknown): string {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  const id = normalizeEmpId(String(raw));
  return id.length <= EMP_ID_LENGTH && /^\d+$/.test(id) ? id.padStart(EMP_ID_LENGTH, '0') : '';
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
    const id = readEmpId(r['id']);
    const table = posInt(r['table']);
    if (!id || table === null) continue;
    byId.set(id, { table });
    employees.push({ id, table });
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

/** 查座位；輸入會先正規化，找不到回傳 null。 */
export function lookupSeat(roster: RosterIndex, empId: string): Seat | null {
  return roster.byId.get(normalizeEmpId(empId)) ?? null;
}
