import { expect, test } from '@playwright/test';

test.describe('首頁入口', () => {
  test('大門 → 進入樂園 → 地圖首頁，設施入口與底部導覽可用', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto('/');
    await expect(page.getByRole('img', { name: /Dream Carnival 夢想嘉年華/ })).toBeVisible();
    const employeeId = page.getByRole('textbox', { name: '員工編號' });
    const enter = page.getByRole('button', { name: '驗票入場' });
    await employeeId.fill('000001');
    await enter.click();
    await expect(page.getByRole('alert')).toHaveText('請輸入 8 碼數字員工編號');
    await employeeId.fill('０００００００１');
    await expect(employeeId).toHaveValue('00000001');
    await enter.click();
    await expect(page).toHaveURL(/\/map$/);
    await expect(page.getByText('目前登入的員編為 00000001')).toBeVisible();

    const facilities = page.getByRole('navigation', { name: '園區設施' });
    for (const label of ['美味菜單', '中獎名單', '來拍張照片吧！']) {
      await expect(facilities.getByRole('link', { name: label })).toBeVisible();
    }
    await expect(page.locator('a.stage').getByText('節目表')).toBeVisible();

    const dock = page.getByRole('navigation', { name: '主要導覽' });
    await dock.getByRole('link', { name: '節目表', exact: true }).click();
    await expect(page).toHaveURL(/\/schedule$/);
    await expect(page.getByText('範例節目 A').first()).toBeVisible();

    await page.getByRole('navigation', { name: '主要導覽' }).getByRole('link', { name: '菜單' }).click();
    await expect(page).toHaveURL(/\/menu$/);
    await expect(page.getByRole('heading', { name: '桌菜菜單' })).toBeVisible();
    await expect(page.getByRole('tabpanel').getByRole('listitem').first()).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('員工編號：最多八碼，換號碼時不會和舊號碼拼成別的編號', async ({ page }) => {
    await page.goto('/');
    const employeeId = page.getByRole('textbox', { name: '員工編號' });
    const paste = (text: string) =>
      employeeId.evaluate((el, value) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData('text', value);
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
      }, text);
    await expect(employeeId).toHaveAttribute('maxlength', '8');
    await employeeId.fill('000012');
    await employeeId.fill('00000034'); // 全選後取代
    await expect(employeeId).toHaveValue('00000034');
    await employeeId.press('End');
    await employeeId.pressSequentially('9'); // 第九碼不收
    await expect(employeeId).toHaveValue('00000034');
    await paste('0000-0056'); // 貼上完整八碼：整組取代
    await expect(employeeId).toHaveValue('00000056');
    await paste('123'); // 會超過八碼：不收
    await expect(employeeId).toHaveValue('00000056');
    await page.getByRole('button', { name: '清除員工編號' }).click();
    await expect(employeeId).toHaveValue('');
  });

  test('不存在的網址回到大門', async ({ page }) => {
    await page.goto('/no-such-page');
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('button', { name: '驗票入場' })).toBeVisible();
  });

  test('主持人以 8 碼員工編號核對賓果卡', async ({ page }) => {
    await page.goto('/verify');
    const employeeId = page.getByRole('textbox', { name: '員工編號' });
    const verify = page.getByRole('button', { name: '核對', exact: true });
    await employeeId.fill('123456789');
    await verify.click();
    await expect(page.getByRole('alert')).toHaveText('請輸入 8 碼數字員工編號。');
    await employeeId.fill('00000001');
    await verify.click();
    await expect(page.getByText('00000001', { exact: true })).toBeVisible();
    await expect(page.getByText('第 42 桌')).toBeVisible();
    await expect(page.locator('app-bingo-card')).toBeVisible();
  });
});
