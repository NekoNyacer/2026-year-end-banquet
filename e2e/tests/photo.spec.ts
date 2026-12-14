import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const facePhoto = fileURLToPath(new URL('./fixtures/two-faces.jpg', import.meta.url));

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
  test.beforeEach(async ({ page }) => {
    // Browser automation checks the JPEG download without opening an OS share sheet.
    await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: () => false }));
  });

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
    await expect(page.getByText('這張照片沒有偵測到人臉')).toBeVisible();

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
    await page.route('**/assets/frames/frames.json', (route) => route.fulfill({
      json: { frames: [
        { id: 'png', name: 'PNG 相框', src: 'assets/frames/yangji-1.png', output: { w: 1080, h: 1440 } },
        { id: 'svg', name: 'SVG 相框', src: 'assets/frames/yangji-2.svg', output: { w: 1080, h: 1440 } },
      ] },
    }));
    await page.goto('/photo');

    const name1 = 'PNG 相框';
    const name2 = 'SVG 相框';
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

  test('五款固定相框及可拖曳相框可切換，移動和重設插圖會更新輸出', async ({ page }) => {
    await page.goto('/photo');
    const next = page.getByRole('button', { name: '下一個相框' });
    const previous = page.getByRole('button', { name: '上一個相框' });
    const names = ['璀璨劇院', '星空熱氣球', '歡樂嘉年華', '夢幻雲朵樂園', '星光遊樂園', '小羊自由佈置（可拖曳插圖）'];
    for (const [i, name] of names.entries()) {
      await expect(page.getByText(name, { exact: true })).toBeVisible();
      await expect(page.getByText(`左右滑動換相框（${i + 1}／6）`)).toBeVisible();
      if (i < names.length - 1) await next.click();
    }

    await page.getByRole('button', { name: '不戴頭套' }).click();
    await page.locator('input[type=file]').setInputFiles(facePhoto);
    const sticker = page.getByRole('button', { name: '移動小羊', exact: true });
    await expect(sticker).toBeVisible();
    await sticker.scrollIntoViewIfNeeded();
    const initial = (await sticker.boundingBox())!;
    const top = () => sticker.evaluate((button: HTMLButtonElement) => Number.parseFloat(button.style.top));
    const initialTop = await top();

    const save = async () => {
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: '儲存到手機' }).click();
      const bytes = await readFile((await (await download).path())!);
      expect(jpegSize(bytes)).toEqual({ w: 1080, h: 1440 });
      return bytes;
    };
    const baseline = await save();
    await sticker.scrollIntoViewIfNeeded();
    const current = (await sticker.boundingBox())!;
    const x = current.x + current.width / 2;
    const y = current.y + current.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 75, y - 65, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await sticker.boundingBox())!.x).toBeGreaterThan(initial.x + 60);
    expect(await top()).toBeLessThan(initialTop);
    await expect(page.getByRole('img', { name: '合成後的照片' })).toBeHidden();
    expect((await save()).equals(baseline)).toBe(false);

    await previous.click();
    await expect(sticker).toBeHidden();
    await next.click();
    await expect(sticker).toBeVisible();
    expect((await sticker.boundingBox())!.x).toBeGreaterThan(initial.x + 60);

    await page.getByRole('button', { name: '重設插圖位置' }).click();
    expect((await save()).equals(baseline)).toBe(true);
    await sticker.scrollIntoViewIfNeeded();
    const reset = (await sticker.boundingBox())!;
    expect(reset.x).toBeCloseTo(initial.x, 0);
    await sticker.press('Shift+ArrowRight');
    expect((await sticker.boundingBox())!.x).toBeGreaterThan(reset.x + 10);
  });

  test('相簿合照的頭套覆蓋頭髮並保留臉部，預覽與 JPEG 都會更新', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    // Isolate the wool overlay from the decorative panels at the edge of a frame.
    await page.route('**/assets/frames/frames.json', (route) => route.fulfill({ json: { frames: [] } }));
    await page.goto('/photo');
    const hood = page.getByRole('button', { name: '插畫小羊' });
    const noHood = page.getByRole('button', { name: '不戴頭套' });
    await expect(hood).toHaveAttribute('aria-pressed', 'true');
    await page.locator('input[type=file]').setInputFiles(facePhoto);
    await expect(page.getByText('已套用 2 個小羊頭套')).toBeVisible();

    const preview = page.getByLabel('照片編輯區，可拖曳與縮放');
    const snapshot = () => preview.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
    const hooded = await snapshot();
    const result = page.getByRole('img', { name: '合成後的照片' });
    // Sample small regions around known features of the 540 × 720 fixture.
    const regions = [
      { name: '左側人物的頭頂', x: 116, y: 258, replaced: true },
      { name: '左側人物的外側鬈髮', x: 39, y: 346, replaced: true },
      { name: '左側人物的下緣鬈髮', x: 66, y: 460, replaced: true },
      { name: '右側人物的頭頂', x: 432, y: 248, replaced: true },
      { name: '右側人物原本的耳朵', x: 351, y: 375, replaced: true },
      { name: '左側人物的眼睛', x: 108, y: 370, replaced: false },
      { name: '右側人物的臉頰', x: 478, y: 401, replaced: false },
      { name: '人物上方的背景', x: 280, y: 175, replaced: false },
      // 頭套照標準羊 D 做成比頭髮大一圈的圓蓬蓬羊毛頭，頭頂上方一小圈背景會被羊毛蓋住，不再檢查「貼近頭頂的背景」
      { name: '兩人頭套之間的空隙', x: 276, y: 312, replaced: false },
      { name: '右側人物的衣服', x: 432, y: 606, replaced: false },
    ];
    const readJpegRegions = () => result.evaluate(async (image: HTMLImageElement, areas) => {
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      return areas.map(({ x, y }) => {
        const left = Math.round(x * canvas.width / 540) - 5;
        const top = Math.round(y * canvas.height / 720) - 5;
        const pixels = ctx.getImageData(left, top, 11, 11).data;
        return Array.from(pixels).filter((_, i) => i % 4 !== 3);
      });
    }, regions);
    const save = async () => {
      const downloaded = page.waitForEvent('download');
      await page.getByRole('button', { name: '儲存到手機' }).click();
      return readFile((await (await downloaded).path())!);
    };
    const withHoods = await save();
    const hoodedRegions = await readJpegRegions();
    await noHood.click();
    await expect(hood).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(snapshot).not.toBe(hooded);
    expect((await save()).equals(withHoods)).toBe(false);
    const originalRegions = await readJpegRegions();

    for (const [i, region] of regions.entries()) {
      const before = originalRegions[i]!;
      const after = hoodedRegions[i]!;
      const delta = before.reduce((total, channel, n) => total + Math.abs(channel - after[n]!), 0) / before.length;
      if (region.replaced) expect(delta, region.name).toBeGreaterThan(45);
      else expect(delta, region.name).toBeLessThan(6);
    }

    await hood.click();
    await expect(page.getByText('已套用 2 個小羊頭套')).toBeVisible();
    expect((await save()).equals(withHoods)).toBe(true);
    expect(errors).toEqual([]);
  });

  test('相機預覽會覆蓋頭髮並讓羊耳避開相框，拍下後仍會對齊合照', async ({ page }) => {
    await page.route('**/assets/frames/frames.json', (route) => route.fulfill({
      json: { frames: [{ id: 'carnival-custom', name: '小羊自由佈置', src: 'assets/frames/carnival-custom.png', output: { w: 1080, h: 1440 } }] },
    }));
    const photo = (await readFile(facePhoto)).toString('base64');
    await page.addInitScript((src) => {
      navigator.mediaDevices.getUserMedia = async () => {
        const image = new Image();
        image.src = `data:image/jpeg;base64,${src}`;
        await image.decode();
        const capture = document.createElement('canvas');
        capture.width = image.width;
        capture.height = image.height;
        const ctx = capture.getContext('2d')!;
        const stream = capture.captureStream(10);
        const timer = setInterval(() => {
          if (stream.getVideoTracks()[0]?.readyState === 'ended') clearInterval(timer);
          else ctx.drawImage(image, 0, 0);
        }, 100);
        return stream;
      };
    }, photo);
    await page.goto('/photo');
    const shutter = page.getByRole('button', { name: '拍照', exact: true });
    await expect(shutter).toBeEnabled();
    const layer = page.locator('video + canvas');
    const alphaAt = (x: number, y: number) => layer.evaluate((c: HTMLCanvasElement, point) => {
      const ctx = c.getContext('2d')!;
      // The front-camera preview mirrors the uploaded fixture used as its source.
      const px = Math.round(c.width * (1 - point.x / 540));
      const py = Math.round(c.height * point.y / 720);
      const pixels = ctx.getImageData(px - 2, py - 2, 5, 5).data;
      let alpha = 0;
      for (let i = 3; i < pixels.length; i += 4) alpha += pixels[i]!;
      return alpha / 25;
    }, { x, y });
    await expect.poll(() => alphaAt(116, 258)).toBeGreaterThan(200);
    await expect.poll(() => alphaAt(432, 248)).toBeGreaterThan(200);
    expect(await alphaAt(108, 370)).toBeLessThan(10);
    expect(await alphaAt(478, 401)).toBeLessThan(10);

    const earPixels = await layer.evaluate(async (canvas: HTMLCanvasElement) => {
      const frame = canvas.parentElement!.querySelector<HTMLImageElement>('img[src$="carnival-custom.png"]')!;
      await frame.decode();
      const { width, height } = canvas;
      const frameCanvas = document.createElement('canvas');
      frameCanvas.width = width;
      frameCanvas.height = height;
      const frameContext = frameCanvas.getContext('2d')!;
      frameContext.drawImage(frame, 0, 0, width, height);
      const framePixels = frameContext.getImageData(0, 0, width, height).data;
      const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
      const counts = { left: 0, right: 0, behindFrame: 0 };
      for (let i = 0; i < pixels.length; i += 4) {
        const red = pixels[i]!;
        const green = pixels[i + 1]!;
        const blue = pixels[i + 2]!;
        // Count pink pixels in the transparent overlay, skipping the cream wool and gold edging.
        if (pixels[i + 3]! < 190 || red < 165 || red - green < 50 || green - blue > 40) continue;
        if (i / 4 % width < width / 2) counts.left++;
        else counts.right++;
        if (framePixels[i + 3]! > 150) counts.behindFrame++;
      }
      return counts;
    });
    expect(earPixels.left).toBeGreaterThan(30);
    expect(earPixels.right).toBeGreaterThan(30);
    expect(earPixels.behindFrame / (earPixels.left + earPixels.right)).toBeLessThan(0.01);

    await shutter.click();
    await expect(page.getByText('已套用 2 個小羊頭套')).toBeVisible();
  });

  test('人臉模型載入失敗時仍可儲存照片', async ({ page }) => {
    await page.route('**/assets/frames/face-landmarker.task', (route) => route.fulfill({ status: 503, body: 'Unavailable' }));
    await page.goto('/photo');
    await page.locator('input[type=file]').setInputFiles(facePhoto);
    await expect(page.getByText('小羊頭套目前無法使用，仍可拍照或儲存。')).toBeVisible();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: '儲存到手機' }).click();
    expect(jpegSize(await readFile((await (await download).path())!))).toEqual({ w: 1080, h: 1440 });
  });
});
