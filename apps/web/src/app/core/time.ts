/** 時間工具：活動在台灣（UTC+8，無日光節約），一律以 +08:00 計算，不依賴手機時區設定。 */
const TZ_OFFSET_MS = 8 * 3600_000;

/** 台灣日期 YYYY-MM-DD */
export function taipeiDateString(ms: number): string {
  return new Date(ms + TZ_OFFSET_MS).toISOString().slice(0, 10);
}

/** 台灣時間 HH:mm 或 HH:mm:ss */
export function taipeiTime(ms: number, withSeconds = false): string {
  const iso = new Date(ms + TZ_OFFSET_MS).toISOString();
  return withSeconds ? iso.slice(11, 19) : iso.slice(11, 16);
}

/** 活動日某個 HH:mm 的時間戳 */
export function eventTimeMs(date: string, hhmm: string): number {
  return Date.parse(`${date}T${hhmm}:00+08:00`);
}

export interface TimedItem {
  time: string;
}

export interface ScheduleState {
  /** before：活動日前或第一項之前；live：進行中；after：最後一項結束後 */
  status: 'before' | 'live' | 'after';
  /** 進行中的項目 index（status = live 時有效，否則 -1） */
  current: number;
  /** 下一個項目 index（沒有則 -1） */
  next: number;
}

/**
 * 依現在時間判斷節目進度。items 需已依時間排序。
 * 每一項從自己的時間持續到下一項開始；最後一項持續 lastItemMinutes 分鐘。
 */
export function scheduleState(items: readonly TimedItem[], date: string, now: number, lastItemMinutes = 30): ScheduleState {
  if (items.length === 0) return { status: 'after', current: -1, next: -1 };
  const starts = items.map((it) => eventTimeMs(date, it.time));
  if (now < starts[0]!) return { status: 'before', current: -1, next: 0 };
  const end = starts[starts.length - 1]! + lastItemMinutes * 60_000;
  if (now >= end) return { status: 'after', current: -1, next: -1 };
  let current = 0;
  for (let i = 0; i < starts.length; i++) if (now >= starts[i]!) current = i;
  return { status: 'live', current, next: current + 1 < items.length ? current + 1 : -1 };
}

/** 依 HH:mm 排序（不改原陣列） */
export function sortByTime<T extends TimedItem>(items: readonly T[]): T[] {
  return items.slice().sort((a, b) => a.time.localeCompare(b.time));
}
