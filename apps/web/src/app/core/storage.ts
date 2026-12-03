/**
 * localStorage / sessionStorage 的安全包裝：私密瀏覽、內建瀏覽器或封鎖儲存時存取會丟例外，
 * 一律 try/catch，失敗時視為沒有資料，不影響畫面運作。
 */
type Kind = 'local' | 'session';

function store(kind: Kind): Storage | null {
  try {
    return kind === 'local' ? globalThis.localStorage : globalThis.sessionStorage;
  } catch {
    return null;
  }
}

export function readString(key: string, kind: Kind = 'local'): string | null {
  try {
    return store(kind)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeString(key: string, value: string, kind: Kind = 'local'): void {
  try {
    store(kind)?.setItem(key, value);
  } catch {
    /* 忽略：儲存失敗不影響功能 */
  }
}

export function removeKey(key: string, kind: Kind = 'local'): void {
  try {
    store(kind)?.removeItem(key);
  } catch {
    /* 忽略 */
  }
}

export function readJson<T>(key: string, kind: Kind = 'local'): T | null {
  const s = readString(key, kind);
  if (s === null) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
}

export function writeJson(key: string, value: unknown, kind: Kind = 'local'): void {
  writeString(key, JSON.stringify(value), kind);
}
