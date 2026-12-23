import { expect, test } from '@playwright/test';

test.describe('角色介紹（卡尼）', () => {
  test('固定一個畫面；橫向挑表情與動作，3D 與靜態可以切換，介紹在中央彈窗', async ({ page }) => {
    await page.goto('/profile');
    await expect(page.getByRole('heading', { name: '角色介紹' })).toBeVisible();
    const nav = page.getByRole('navigation', { name: '主要導覽' });
    await expect(nav.getByRole('link', { name: '主舞台' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('tab')).toHaveText(['認識卡尼', '造型細節']);

    const model = page.locator('.model');
    const mode = page.getByRole('group', { name: '顯示方式' });
    const kinds = page.getByRole('group', { name: '挑選類別' });
    await expect(model).toHaveClass(/is-3d/, { timeout: 30_000 });

    // 不捲動，小尺寸手機上挑選列也完整露出
    for (const size of [page.viewportSize()!, { width: 375, height: 548 }, { width: 320, height: 568 }]) {
      await page.setViewportSize(size);
      const overflow = () =>
        page.locator('app-profile ion-content').evaluate(async (c) => {
          const el = await (c as unknown as { getScrollElement(): Promise<HTMLElement> }).getScrollElement();
          return el.scrollHeight - el.clientHeight;
        });
      await expect.poll(overflow).toBe(0);
      const strip = (await page.getByRole('list', { name: '卡尼的表情' }).boundingBox())!;
      expect(strip.y + strip.height).toBeLessThanOrEqual((await nav.boundingBox())!.y + 1);
    }

    // 靜態：全身算圖，和 3D 同一個舞台；選表情、動作會換圖
    await mode.getByRole('button', { name: '靜態' }).click();
    await expect(model).not.toHaveClass(/is-3d/);
    await expect(model.locator('canvas')).toBeHidden();
    await kinds.getByRole('button', { name: '動作' }).click();
    await page.getByRole('button', { name: '鞠躬' }).click();
    await expect(model.getByRole('img')).toHaveAttribute('src', /still_pose_bow/);
    await page.getByRole('button', { name: '站好' }).click();
    await expect(model.getByRole('img')).toHaveAttribute('src', /still_expr_happy_closed/);
    await kinds.getByRole('button', { name: '表情' }).click();
    await page.getByRole('button', { name: '想睡' }).click();
    await expect(model.getByRole('img')).toHaveAttribute('src', /still_expr_sleepy/);

    // 切回 3D：模型帶著剛才選的表情；單次動作播完回到站好
    await mode.getByRole('button', { name: '3D' }).click();
    await expect(model).toHaveClass(/is-3d/);
    await expect(model.locator('canvas')).toBeVisible();
    await expect(model).toHaveAttribute('data-expression', 'sleepy');
    await kinds.getByRole('button', { name: '動作' }).click();
    await page.getByRole('button', { name: '揮手打招呼' }).click();
    await expect(model).toHaveAttribute('data-clip', 'wave_right');
    await expect(page.getByRole('button', { name: '站好' })).toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 });

    // 介紹：畫面中央的彈窗
    await page.getByRole('button', { name: '詳細介紹' }).click();
    const intro = page.getByRole('dialog', { name: /卡尼/ });
    await expect(intro.getByText('最喜歡')).toBeVisible();
    await intro.getByRole('button', { name: '關閉' }).first().click();
    await expect(intro).toBeHidden();

    await nav.getByRole('link', { name: '主舞台' }).click();
    await expect(page).toHaveURL(/\/map$/);
  });
});
