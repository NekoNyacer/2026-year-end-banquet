import { expect, test } from '@playwright/test';

test.describe('角色介紹（卡尼）', () => {
  test('網址直接開「表情動作」也會載入 3D', async ({ page }) => {
    await page.goto('/profile?tab=gallery');
    await expect(page.getByRole('tab', { name: '表情動作' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.model.is-3d')).toBeVisible({ timeout: 30_000 });
  });
});
