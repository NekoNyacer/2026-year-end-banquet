import { defineConfig, devices } from '@playwright/test';

/**
 * 手機 viewport E2E（規格 §9.1）：首頁入口、名單刷新與失敗情境、相框流程（以假檔案）、賓果加入到得獎。
 *
 * 前端：apps/web 以 e2e 設定建置（正式最佳化，後端指向 localhost:8787），由 serve.mjs 在 :4200 提供。
 * 後端：與正式部署相同的 game-server 映像，ALLOWED_ORIGINS 需包含 http://localhost:4200。
 * 一般用 Docker 跑（npm run test:docker），不需要在本機安裝瀏覽器。
 */
export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  // 賓果測試共用同一個後端場次，依序執行
  workers: 1,
  fullyParallel: false,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:4200',
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    // Service Worker 會攔截請求，使 page.route 模擬的失敗情境失效
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'android-chrome', use: { ...devices['Pixel 7'] } },
    { name: 'iphone-webkit', use: { ...devices['iPhone 15'] } },
  ],
  webServer: {
    command: 'node serve.mjs',
    url: 'http://localhost:4200/index.html',
    reuseExistingServer: true,
    stdout: 'ignore',
  },
});
