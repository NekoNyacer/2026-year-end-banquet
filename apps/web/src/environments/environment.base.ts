import type { Environment } from './environment.model';

/**
 * 正式環境設定（environment.ts 直接使用；development 版在此基礎上覆寫）。
 * 標示 [待確認] 的值須在部署前替換。
 */
export const baseEnvironment: Environment = {
  production: true,
  features: { photoShare: false },
  photoShareUrl: '', // [待確認] 收件工具網址
  shortUrl: 'example.invalid/party', // [待確認] 短網址
  cardSalt: 'yearend-2027-v1',
  event: {
    title: '夢想嘉年華',
    subtitle: '2027.01.15（五）旺年會 · 北中南三地連線',
    org: '國泰世華銀行資訊板塊',
    date: '2027-01-15',
    closeDate: '2027-01-22',
    freezeDate: '2027-01-12',
  },
};
