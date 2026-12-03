/** 靜態內容的型別與讀取。改內容＝改 assets/content 下的 JSON 後重新部署。 */
export interface ScheduleItem {
  time: string;
  title: string;
  desc?: string;
}

export interface ScheduleDoc {
  updatedAt: string;
  note: string;
  items: ScheduleItem[];
}

export interface Dish {
  order: number;
  name: string;
  desc?: string;
  /** 供應地區（台北／台中／高雄）。未填者只在未套用地區篩選時顯示 */
  region?: string;
  /** 只顯示資料中有的標註（素食、過敏等），前端不自行推定 */
  tags?: string[];
}

export interface MenuDoc {
  updatedAt?: string;
  note: string;
  dishes: Dish[];
}

export type ContentName = 'schedule' | 'menu' | 'winners' | 'bingo' | 'roster';

/**
 * 讀取 assets/content 下的 JSON。
 * 使用 no-cache 讓瀏覽器每次都向伺服器驗證（GitHub Pages 預設 max-age=600，不加的話最久 10 分鐘看不到新資料）；
 * 離線時由 Service Worker 的 freshness 策略回傳快取版本。
 */
export async function loadContent<T>(name: ContentName): Promise<T> {
  const res = await fetch(`assets/content/${name}.json`, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}
