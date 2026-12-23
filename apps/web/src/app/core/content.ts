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
  /** 只顯示資料中有的標註（素食、過敏等），前端不自行推定 */
  tags?: string[];
}

export interface MenuRegion {
  /** 地區識別碼（north／central／south） */
  id: string;
  /** 頁籤顯示名稱（北部／中部／南部） */
  label: string;
  /** 該地區專屬備註 */
  note?: string;
  dishes: Dish[];
}

export interface MenuDoc {
  updatedAt?: string;
  note?: string;
  regions: MenuRegion[];
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 宴會廳的一桌。t 是桌號（字串，可放「素」這類非數字標記），d 對應 depts 的 key */
export interface HallTable {
  t: string;
  x: number;
  y: number;
  d?: string;
  /** 不屬於任何部門時的底色；都沒有則畫白色 */
  color?: string;
}

export interface HallDept {
  key: string;
  name: string;
  color: string;
  /** 部門名稱標籤的位置 */
  x: number;
  y: number;
}

export interface FoyerStation {
  name: string;
  x: number;
  y: number;
  color: string;
  desc?: string;
}

/** 場地圖（assets/content/venue.json）：宴會廳桌位（座標系 hall.width × hall.height）與 6F 場外攤位（座標系 450 × 620） */
export interface VenueDoc {
  updatedAt?: string;
  note?: string;
  hall: {
    name: string;
    width: number;
    height: number;
    screens: Rect[];
    stage: Rect & { label: string };
    headTables: { x: number; y: number; label: string }[];
    /** 底邊出入口的 x 座標 */
    exits: number[];
    depts: HallDept[];
    tables: HallTable[];
  };
  foyer: {
    name: string;
    stations: FoyerStation[];
  };
}

export interface KaniItem {
  /** 對應圖檔 assets/kani/img/<前綴>_<key>.webp（表情、動作另有全身的 still_<前綴>_<key>.webp） */
  key: string;
  label: string;
  desc?: string;
}

/** 角色介紹頁（assets/content/kani.json） */
export interface KaniDoc {
  name: string;
  /** 名字旁的英文小字 */
  nameEn: string;
  /** 身分 */
  role: string;
  /** 「認識卡尼」分頁的資料列（個性、最喜歡、口頭禪…） */
  facts: { label: string; value: string }[];
  expressions: KaniItem[];
  /** expression＝播這個動作時 3D 模型換上的表情（expressions 的 key，對應算圖時用的表情） */
  poses: (KaniItem & { expression?: string })[];
  /** 「造型細節」分頁上方的提示 */
  detailHint: string;
  /** 造型細節；標記在正面圖上的位置見 profile.ts 的 SPOTS */
  details: (KaniItem & { tag: string; desc: string })[];
}

export type ContentName = 'schedule' | 'menu' | 'winners' | 'bingo' | 'roster' | 'venue' | 'kani';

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
