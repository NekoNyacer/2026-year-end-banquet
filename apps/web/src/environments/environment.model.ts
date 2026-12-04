/** 前端設定集中於此。靜態版：沒有後端，內容都在 assets/content 的 JSON。 */
export interface Environment {
  production: boolean;
  features: {
    /** 自願分享照片（預設關閉） */
    photoShare: boolean;
  };
  /** 主辦方既有的照片收件網址 [待確認] */
  photoShareUrl: string;
  /** 頁尾顯示的短網址文字 [待確認] */
  shortUrl: string;
  /**
   * 賓果卡的亂數種子前綴：賓果卡 = f(cardSalt, 員工編號)。
   * 活動前改了它，所有人的卡都會重新洗牌；活動開始後不要改。
   */
  cardSalt: string;
  event: {
    title: string;
    subtitle: string;
    /** 主辦單位（大門門票票根上的抬頭） */
    org: string;
    /** 活動日（YYYY-MM-DD，台灣時間） */
    date: string;
    /** 保留期結束日 */
    closeDate: string;
    /** 部署凍結日：之後不再提示新版本 */
    freezeDate: string;
  };
}
