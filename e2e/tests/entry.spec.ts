import { expect, test } from '@playwright/test';

test.describe('首頁入口', () => {
  test('大門 → 進入樂園 → 地圖首頁，設施入口與底部導覽可用', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto('/');
    await expect(page.getByRole('img', { name: /Dream Carnival 夢想嘉年華/ })).toBeVisible();
    await page.getByPlaceholder('請輸入員工編號').fill('000001');
    await page.getByRole('button', { name: '進入樂園' }).click();
    await expect(page).toHaveURL(/\/map$/);

    const facilities = page.getByRole('navigation', { name: '園區設施' });
    for (const label of ['節目表', '桌菜菜單', '得獎名單', '吉祥物拍照']) {
      await expect(facilities.getByRole('link', { name: label })).toBeVisible();
    }

    // 賓果狀態：前端 → 遊戲後端 /status（CORS），取得到就不會是「目前未連線」
    const bingo = page.getByRole('link', { name: /賓果大挑戰/ });
    await expect(bingo).toBeVisible();
    await expect(bingo.locator('.badge')).toHaveText(/未開放|等待中|進行中|已結束/);

    const dock = page.getByRole('navigation', { name: '主要導覽' });
    await dock.getByRole('link', { name: '節目' }).click();
    await expect(page).toHaveURL(/\/schedule$/);
    await expect(page.getByText('範例節目 A').first()).toBeVisible();

    await page.getByRole('navigation', { name: '主要導覽' }).getByRole('link', { name: '菜單' }).click();
    await expect(page).toHaveURL(/\/menu$/);
    await expect(page.getByText(/範例菜色/).first()).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('不存在的網址回到大門', async ({ page }) => {
    await page.goto('/no-such-page');
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('button', { name: '進入樂園' })).toBeVisible();
  });
});
