import { expect, test } from '@playwright/test';

// 以 page.route 模擬已發布名單載入失敗
const MOCK = '**/assets/content/winners.json';
const COOLDOWN_MS = 3100;

test.describe('得獎名單', () => {
  test('示範資料、搜尋（姓名／員工編號）、獎項篩選', async ({ page }) => {
    await page.goto('/winners');
    await expect(page.getByText('範例姓名 A')).toBeVisible();

    const select = page.locator('ion-select[label="獎項類型"]');
    const dialog = page.getByRole('alertdialog');
    await expect(select.locator('[part="text"]')).toHaveText('頭獎');
    await select.click();
    await expect(dialog.getByRole('radio', { name: '全部' })).toHaveCount(0);
    await dialog.getByRole('radio', { name: '二獎' }).click();
    await dialog.getByRole('button', { name: '確定' }).click();

    const search = page.getByRole('searchbox', { name: '搜尋姓名或員工編號' });
    await search.fill('00000123');
    await expect(page.getByText('範例姓名 C')).toBeVisible();
    await expect(page.getByText('範例姓名 A')).toBeHidden();

    await search.fill('沒有這個人');
    await expect(page.getByText('找不到符合的名字或員工編號')).toBeVisible();

    await search.fill('');
    await select.click();
    await dialog.getByRole('radio', { name: '頭獎' }).click();
    await dialog.getByRole('button', { name: '確定' }).click();
    await expect(page.getByText('範例姓名 A')).toBeVisible();
    await expect(page.getByText('範例姓名 B')).toBeHidden();

    await expect(page.getByRole('navigation', { name: '得獎名單分頁' })).toBeHidden();
  });

  test('大量得獎名單依獎項分頁，搜尋時回到第一頁', async ({ page }) => {
    const rows = Array.from({ length: 41 }, (_, index) => ({
      prize: '頭獎',
      name: `得獎人 ${index + 1}`,
      empId: String(index + 1).padStart(8, '0'),
    }));
    await page.route(MOCK, (route) => route.fulfill({
      json: {
        batches: [
          { batchId: 'old', title: '第 1 批', rows: rows.slice(15) },
          { batchId: 'new', title: '第 2 批', rows: rows.slice(0, 15) },
        ],
      },
    }));
    await page.goto('/winners');

    const pagination = page.getByRole('navigation', { name: '得獎名單分頁' });
    const previous = pagination.getByRole('button', { name: '上一頁' });
    const next = pagination.getByRole('button', { name: '下一頁' });
    await expect(pagination).toContainText('第 1 頁，共 3 頁');
    await expect(previous).toBeDisabled();
    await expect(page.getByText('得獎人 20', { exact: true })).toBeVisible();
    await expect(page.getByText('得獎人 21', { exact: true })).toBeHidden();

    await next.click();
    await next.click();
    await expect(next).toBeDisabled();
    await expect(page.getByText('得獎人 41', { exact: true })).toBeVisible();
    await previous.click();
    await expect(pagination).toContainText('第 2 頁，共 3 頁');

    const search = page.getByRole('searchbox', { name: '搜尋姓名或員工編號' });
    await search.fill('00000041');
    await expect(page.getByText('得獎人 41', { exact: true })).toBeVisible();
    await expect(pagination).toBeHidden();
    await search.clear();
    await expect(pagination).toContainText('第 1 頁，共 3 頁');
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
