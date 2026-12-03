import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

/** 讀 JPEG 的 SOF 區段取得寬高 */
function jpegSize(buf: Buffer): { w: number; h: number } {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('not a JPEG');
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) throw new Error(`bad marker at ${i}`);
    const marker = buf[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    }
    i += 2 + buf.readUInt16BE(i + 2);
  }
  throw new Error('SOF not found');
}

test.describe('吉祥物拍照', () => {
  test('相機不可用 → 從相簿選假圖片 → 編輯 → 儲存 1080×1440 JPEG', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/photo');

    // 測試環境沒有相機：應提示改用相簿（不授權相機權限）
    await expect(page.getByRole('button', { name: '從相簿選擇' })).toBeVisible();

    // 在瀏覽器內畫一張 1200×900 的假照片
    const bytes = await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 1200;
      c.height = 900;
      const g = c.getContext('2d')!;
      g.fillStyle = '#3a9ed7';
      g.fillRect(0, 0, 1200, 900);
      g.fillStyle = '#dd403b';
      g.fillRect(300, 200, 600, 500);
      const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'));
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    });
    await page.locator('input[type=file]').setInputFiles({ name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from(bytes) });

    await expect(page.getByRole('heading', { name: '拍好了！' })).toBeVisible();
    const editor = page.getByLabel('照片編輯區，可拖曳與縮放');
    await expect(editor).toBeVisible();

    // 拖曳一下（確認編輯互動不出錯）
    const box = (await editor.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 30, { steps: 5 });
    await page.mouse.up();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: '儲存到手機' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^dream-carnival-\d+\.jpg$/);
    const buf = await readFile((await download.path())!);
    expect(jpegSize(buf)).toEqual({ w: 1080, h: 1440 });

    // 下載不成功時的備援：頁面上顯示合成圖供長按儲存
    await expect(page.getByRole('img', { name: '合成後的照片' })).toBeVisible();
    // 分享功能在主辦方確認前關閉
    await expect(page.getByRole('button', { name: /分享給主辦方/ })).toBeDisabled();
    expect(errors).toEqual([]);
  });

  test('左右滑動切換相框（PNG／SVG），輸出的相框跟著換', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/photo');

    const name1 = '羊吉祥物（PLACEHOLDER）';
    const name2 = '向量相框（PLACEHOLDER）';
    const overlay = page.locator('img[src*="assets/frames/"]');
    const preview = page.locator('video').locator('..');
    await expect(page.getByText('左右滑動換相框（1／2）')).toBeVisible();
    await expect(page.getByText(name1)).toBeVisible();
    await expect(overlay).toHaveAttribute('src', /yangji-1\.png$/);

    /** 在元素中央水平（或垂直）拖一段距離 */
    const drag = async (target: typeof preview, dx: number, dy = 0) => {
      await target.scrollIntoViewIfNeeded();
      const box = (await target.boundingBox())!;
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 6 });
      await page.mouse.up();
    };

    // 相機畫面：往左滑 → 下一個（SVG），再往左 → 循環回第一個，往右 → 回到 SVG
    await drag(preview, -150);
    await expect(page.getByText(name2)).toBeVisible();
    await expect(page.getByText('左右滑動換相框（2／2）')).toBeVisible();
    await expect(overlay).toHaveAttribute('src', /yangji-2\.svg$/);
    await drag(preview, -150);
    await expect(page.getByText('左右滑動換相框（1／2）')).toBeVisible();
    await drag(preview, 150);
    await expect(page.getByText('左右滑動換相框（2／2）')).toBeVisible();

    // 上下滑、太短的滑動都不算
    await drag(preview, 10, 200);
    await drag(preview, -20);
    await expect(page.getByText('左右滑動換相框（2／2）')).toBeVisible();

    // 選一張假照片進編輯：藍底（左緣 x=20 處是藍色），中間有紅塊
    const bytes = await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 1200;
      c.height = 900;
      const g = c.getContext('2d')!;
      g.fillStyle = '#3a9ed7';
      g.fillRect(0, 0, 1200, 900);
      g.fillStyle = '#dd403b';
      g.fillRect(300, 200, 600, 500);
      const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'));
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    });
    await page.locator('input[type=file]').setInputFiles({ name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from(bytes) });
    await expect(page.getByRole('heading', { name: '拍好了！' })).toBeVisible();
    await expect(page.getByText('左右滑動換相框（2／2）')).toBeVisible(); // 相框選擇保留到編輯畫面

    /** 儲存後讀合成圖在 (20, 720) 的顏色（SVG 相框左緣是紅色框，PNG 相框此處透明） */
    const savedPixel = async () => {
      const dl = page.waitForEvent('download');
      await page.getByRole('button', { name: '儲存到手機' }).click();
      const buf = await readFile((await (await dl).path())!);
      expect(jpegSize(buf)).toEqual({ w: 1080, h: 1440 });
      return page.getByRole('img', { name: '合成後的照片' }).evaluate(async (el) => {
        const img = el as HTMLImageElement;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const g = c.getContext('2d')!;
        g.drawImage(img, 0, 0);
        const [r, gr, b] = g.getImageData(20, 720, 1, 1).data;
        return { r: r!, g: gr!, b: b! };
      });
    };

    const red = await savedPixel(); // SVG 相框
    expect(red.r).toBeGreaterThan(170);
    expect(red.b).toBeLessThan(120);

    // 編輯畫面：滑相框列（一指拖曳是移動相片，不是換相框）→ 回第一個；換相框後舊的儲存結果作廢
    const bar = page.getByLabel('下一個相框').locator('..');
    await drag(bar, -150);
    await expect(page.getByText('左右滑動換相框（1／2）')).toBeVisible();
    await expect(page.getByRole('img', { name: '合成後的照片' })).toBeHidden();
    const blue = await savedPixel(); // PNG 相框在這個位置是透明，看到的是照片的藍
    expect(blue.b).toBeGreaterThan(150);
    expect(blue.r).toBeLessThan(120);

    // 箭頭按鈕也能切換
    await page.getByLabel('上一個相框').click();
    await expect(page.getByText('左右滑動換相框（2／2）')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('Responsive 匯出（只有 viewBox、沒有 width／height）的 SVG 相框也能套用；只有一個相框時不顯示切換列', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/assets/frames/frames.json', (route) =>
      route.fulfill({
        json: { frames: [{ id: 'resp', name: 'Responsive SVG', src: 'assets/frames/resp.svg', output: { w: 1080, h: 1440 } }] },
      }),
    );
    // 左緣 60px 寬的綠色條
    await page.route('**/assets/frames/resp.svg', (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1440"><rect width="60" height="1440" fill="#00ff00"/></svg>',
      }),
    );
    await page.goto('/photo');
    await expect(page.getByRole('button', { name: '從相簿選擇' })).toBeVisible();
    await expect(page.getByLabel('下一個相框')).toHaveCount(0);

    const bytes = await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 1200;
      c.height = 900;
      const g = c.getContext('2d')!;
      g.fillStyle = '#3a9ed7';
      g.fillRect(0, 0, 1200, 900);
      const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'));
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    });
    await page.locator('input[type=file]').setInputFiles({ name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from(bytes) });
    await expect(page.getByRole('heading', { name: '拍好了！' })).toBeVisible();

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: '儲存到手機' }).click();
    await download;
    const px = await page.getByRole('img', { name: '合成後的照片' }).evaluate(async (el) => {
      const img = el as HTMLImageElement;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const [r, gr, b] = g.getImageData(30, 720, 1, 1).data;
      return { r: r!, g: gr!, b: b! };
    });
    expect(px.g).toBeGreaterThan(170);
    expect(px.r).toBeLessThan(100);
    expect(px.b).toBeLessThan(100);
    expect(errors).toEqual([]);
  });
});
