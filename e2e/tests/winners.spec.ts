import { expect, test } from '@playwright/test';

// Firebase 尚未設定，前端讀 assets/mock/winners.json（示範資料）；以 page.route 模擬網路失敗
const MOCK = '**/assets/mock/winners.json';
const COOLDOWN_MS = 3100;

test.describe('得獎名單', () => {
  test('示範資料、搜尋（姓名／員工編號）、獎項篩選', async ({ page }) => {
    await page.goto('/winners');
    await expect(page.getByRole('note').filter({ hasText: '示範資料' })).toBeVisible();
    await expect(page.getByText('範例姓名 A')).toBeVisible();

    const search = page.getByRole('searchbox', { name: '搜尋姓名或員工編號' });
    await search.fill('000123');
    await expect(page.getByText('範例姓名 C')).toBeVisible();
    await expect(page.getByText('範例姓名 A')).toBeHidden();

    await search.fill('沒有這個人');
    await expect(page.getByText('找不到符合的名字或員工編號')).toBeVisible();

    await search.fill('');
    await page.getByRole('group', { name: '依獎項篩選' }).getByRole('button', { name: '頭獎' }).click();
    await expect(page.getByText('範例姓名 A')).toBeVisible();
    await expect(page.getByText('範例姓名 B')).toBeHidden();
  });

  test('更新失敗：保留上次的名單並提示，網路恢復後重試成功', async ({ page }) => {
    await page.goto('/winners');
    await expect(page.getByText('範例姓名 A')).toBeVisible();

    await page.route(MOCK, (r) => r.abort('internetdisconnected'));
    await page.waitForTimeout(COOLDOWN_MS);
    await page.getByRole('button', { name: '更新名單' }).click();
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('無法更新名單');
    await expect(alert).toContainText('可能不是最新結果');
    await expect(page.getByText('範例姓名 A')).toBeVisible();

    await page.unroute(MOCK);
    await page.waitForTimeout(COOLDOWN_MS);
    await alert.getByRole('button', { name: '重試' }).click();
    await expect(alert).toBeHidden();
    await expect(page.getByText('範例姓名 A')).toBeVisible();
  });

  test('第一次就載入失敗：顯示錯誤與重試', async ({ page }) => {
    await page.route(MOCK, (r) => r.abort('internetdisconnected'));
    await page.goto('/winners');
    await expect(page.getByRole('alert')).toContainText('無法載入名單');
    await expect(page.getByText('尚未取得名單')).toBeVisible();
  });

  test('更新按鈕有 3 秒冷卻', async ({ page }) => {
    await page.goto('/winners');
    await expect(page.getByText('範例姓名 A')).toBeVisible();
    const btn = page.getByRole('button', { name: '更新名單' });
    await expect(btn).toBeDisabled();
    await expect(btn).toBeEnabled({ timeout: 5000 });
  });
});
