import { expect, test } from '@playwright/test';

test.describe('角色介紹（卡尼）', () => {
  test('三個分頁：表情動作是 3D、造型細節是靜態圖', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

    await page.goto('/profile');
    // 認識卡尼
    await expect(page.getByRole('tab', { name: '認識卡尼' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('heading', { name: /卡尼/ })).toBeVisible();
    await expect(page.getByText('「跟著星光走，今晚一起玩到最高點！」')).toBeVisible();
    await expect(page.getByRole('link', { name: '回到園區地圖' })).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(0); // 還沒打開表情動作，不載入 3D

    // 表情動作：大圖是 3D 模型，預設「眨眼 03 / 13」
    await page.getByRole('tab', { name: '表情動作' }).click();
    await expect(page).toHaveURL(/tab=gallery/);
    const model = page.locator('.model');
    const caption = page.locator('.caption');
    await expect(caption).toContainText('眨眼');
    await expect(caption).toContainText('03 / 13');
    await expect(model).toHaveClass(/is-3d/, { timeout: 30_000 });
    await expect(model.locator('canvas')).toHaveCount(1);
    await expect(model).toHaveAttribute('data-expression', 'wink');
    await expect(model).toHaveAttribute('data-clip', 'idle');
    await expect(page.getByText('蓬蓬毛')).toHaveCount(0);

    // 換表情＝換臉，動作維持待機
    await page.getByRole('button', { name: '下一張' }).click();
    await expect(caption).toContainText('驚訝');
    await expect(model).toHaveAttribute('data-expression', 'surprised');
    await page.getByRole('button', { name: '上一張' }).click();
    await page.getByRole('button', { name: '上一張' }).click();
    await expect(caption).toContainText('大笑');
    await page.getByRole('list', { name: '表情列表' }).getByRole('button', { name: '想睡' }).click();
    await expect(caption).toContainText('13 / 13');
    await expect(model).toHaveAttribute('data-expression', 'sleepy');
    await expect(model).toHaveAttribute('data-clip', 'idle');

    // 換動作＝播動作，並換上該動作算圖用的表情
    await page.getByRole('button', { name: /^動作/ }).click();
    await expect(caption).toContainText('歡呼跳躍');
    await expect(caption).toContainText('01 / 08');
    await expect(model).toHaveAttribute('data-clip', 'cheer_jump');
    await expect(model).toHaveAttribute('data-expression', 'excited');
    await expect(page.getByRole('list', { name: '動作列表' }).getByRole('button')).toHaveCount(8);
    await page.getByRole('list', { name: '動作列表' }).getByRole('button', { name: '鞠躬' }).click();
    await expect(model).toHaveAttribute('data-clip', 'bow');
    await expect(model).toHaveAttribute('data-expression', 'happy_closed');
    // 單次動作播完會回到待機
    await expect(model).toHaveAttribute('data-clip', 'idle', { timeout: 15_000 });

    // 放大鈕打開算圖
    await page.getByRole('button', { name: '放大鞠躬的算圖' }).click();
    await expect(page.locator('dialog .zoom-img')).toHaveAttribute('src', /pose_bow\.webp/);
    await page.keyboard.press('Escape');

    // 造型細節：靜態正面圖＋固定標記，點標記換說明卡、配色展開
    await page.getByRole('tab', { name: '造型細節' }).click();
    const stage = page.locator('#kani-panel-style .stage');
    await expect(stage.locator('img.front')).toBeVisible();
    await expect(stage.locator('canvas')).toHaveCount(0);
    await expect(page.locator('.crop')).toContainText('星光勳章');
    await page.getByRole('button', { name: '粉嫩耳朵', exact: true }).click();
    await expect(page.getByRole('button', { name: '粉嫩耳朵', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.crop')).toContainText('大大的粉色耳朵');
    await expect(stage.locator('.spot.on')).toHaveAttribute('data-key', 'ear');
    await page.getByRole('button', { name: /角色配色/ }).click();
    await expect(page.getByText('#B71002')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('網址直接開「表情動作」也會載入 3D', async ({ page }) => {
    await page.goto('/profile?tab=gallery');
    await expect(page.getByRole('tab', { name: '表情動作' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.model.is-3d')).toBeVisible({ timeout: 30_000 });
  });
});
