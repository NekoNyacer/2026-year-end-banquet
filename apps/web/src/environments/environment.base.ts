import type { Environment } from './environment.model';

/**
 * 正式環境設定（environment.ts 直接使用；development 版在此基礎上覆寫）。
 * 標示 [待確認] 的值須在部署前替換。
 */
export const baseEnvironment: Environment = {
  production: true,
  gameHttpUrl: 'https://game.example.invalid', // [待確認] 遊戲網域（Cloudflare 具名通道）
  gameWsUrl: 'wss://game.example.invalid/ws', // [待確認]
  firebaseConfig: null, // [待確認] Firebase 專案建立後填入 firebaseConfig
  features: { photoShare: false },
  photoShareUrl: '', // [待確認] 收件工具網址
  shortUrl: 'example.invalid/party', // [待確認] 短網址
  event: {
    title: '夢想嘉年華',
    subtitle: '2027.01.15（五）旺年會 · 北中南三地連線',
    date: '2027-01-15',
    closeDate: '2027-01-22',
    freezeDate: '2027-01-12',
  },
};
