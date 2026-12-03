/** 前端設定集中於此（規格 §5.1）。外部帳號相關值以 [待確認] 標示，部署前替換。 */
export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

export interface Environment {
  production: boolean;
  /** 遊戲後端 HTTP 根網址（/status、/healthz） */
  gameHttpUrl: string;
  /** 遊戲後端 WebSocket 端點 */
  gameWsUrl: string;
  /** null = 尚未設定 Firebase；中獎名單改顯示示範資料、後台顯示設定說明 */
  firebaseConfig: FirebaseWebConfig | null;
  features: {
    /** 自願分享照片（預設關閉） */
    photoShare: boolean;
  };
  /** 主辦方既有的照片收件網址 [待確認] */
  photoShareUrl: string;
  /** 頁尾顯示的短網址文字 [待確認] */
  shortUrl: string;
  event: {
    title: string;
    subtitle: string;
    /** 活動日（YYYY-MM-DD，台灣時間） */
    date: string;
    /** 保留期結束日 */
    closeDate: string;
    /** 部署凍結日：之後不再提示新版本 */
    freezeDate: string;
  };
}
