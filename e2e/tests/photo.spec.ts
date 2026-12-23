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
    expect(errors).toEqual([]);
  });

  test('相簿合照的頭套覆蓋頭髮並保留臉部，預覽與 JPEG 都會更新', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/photo');
    const hood = page.getByRole('button', { name: '啟用 3D 小羊頭套' });
    const noHood = page.getByRole('button', { name: '關閉頭套' });
    await expect(hood).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('group', { name: '3D 小羊頭套' }).getByRole('button')).toHaveCount(2);
    await expect(page.getByRole('button', { name: '下一個相框' })).toHaveCount(0);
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
    await expect(noHood).toHaveAttribute('aria-pressed', 'true');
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

  test('低光相機預覽可開關 3D 小羊頭套，拍下後仍會對齊合照', async ({ page }) => {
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
          else {
            ctx.drawImage(image, 0, 0);
            ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
            ctx.fillRect(0, 0, capture.width, capture.height);
          }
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
      // The full-screen preview crops the 540 × 720 source like object-fit: cover.
      const k = Math.max(c.width / 540, c.height / 720);
      const px = Math.round(c.width / 2 + (270 - point.x) * k);
      const py = Math.round(c.height / 2 + (point.y - 360) * k);
      const pixels = ctx.getImageData(px - 2, py - 2, 5, 5).data;
      let alpha = 0;
      for (let i = 3; i < pixels.length; i += 4) alpha += pixels[i]!;
      return alpha / 25;
    }, { x, y });
    await expect.poll(() => alphaAt(116, 258)).toBeGreaterThan(200);
    await expect.poll(() => alphaAt(432, 248)).toBeGreaterThan(200);
    expect(await alphaAt(108, 370)).toBeLessThan(10);
    expect(await alphaAt(430, 390)).toBeLessThan(10);

    await page.getByRole('button', { name: '關閉頭套' }).click();
    await expect.poll(() => alphaAt(116, 258)).toBe(0);
    await page.getByRole('button', { name: '啟用 3D 小羊頭套' }).click();
    await expect.poll(() => alphaAt(116, 258)).toBeGreaterThan(200);

    // 預覽滿版，且存下來的照片和預覽同比例
    const view = page.viewportSize()!;
    expect(await layer.boundingBox()).toEqual({ x: 0, y: 0, width: view.width, height: view.height });
    await shutter.click();
    await expect(page.getByText('已套用 2 個小羊頭套')).toBeVisible();
    const downloaded = page.waitForEvent('download');
    await page.getByRole('button', { name: '儲存到手機' }).click();
    const size = jpegSize(await readFile((await (await downloaded).path())!));
    expect(size.w / size.h).toBeCloseTo(view.width / view.height, 2);
  });

  test('3D 卡尼：可調整位置、大小、動作、表情，並合成到照片上', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    // 素色的假鏡頭：照片上不是這個顏色的地方就是卡尼
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        const c = document.createElement('canvas');
        c.width = 540;
        c.height = 720;
        const g = c.getContext('2d')!;
        const stream = c.captureStream(10);
        setInterval(() => {
          g.fillStyle = '#00c000';
          g.fillRect(0, 0, 540, 720);
        }, 100);
        return stream;
      };
    });
    await page.goto('/photo');
    const shutter = page.getByRole('button', { name: '拍照', exact: true });
    await expect(shutter).toBeEnabled();
    const kani = page.getByRole('button', { name: '卡尼', exact: true });
    await kani.click();
    await expect(page.getByRole('button', { name: '放大卡尼' })).toBeVisible({ timeout: 30_000 });

    await page.getByRole('button', { name: '動作' }).click();
    await page.getByRole('button', { name: '揮手打招呼' }).click();
    await expect(page.getByRole('button', { name: '揮手打招呼' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: '表情' }).click();
    await page.getByRole('button', { name: '眨眼' }).click();
    await expect(page.getByRole('button', { name: '眨眼' })).toHaveAttribute('aria-pressed', 'true');

    /** 存檔後，照片上卡尼佔的範圍（比例） */
    const saved = async () => {
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: '儲存到手機' }).click();
      await download;
      return page.getByRole('img', { name: '合成後的照片' }).evaluate(async (image: HTMLImageElement) => {
        await image.decode();
        const c = document.createElement('canvas');
        c.width = 200;
        c.height = 400;
        const g = c.getContext('2d')!;
        g.drawImage(image, 0, 0, 200, 400);
        const px = g.getImageData(0, 0, 200, 400).data;
        let [left, right, top, bottom] = [200, -1, 400, -1];
        for (let i = 0; i < px.length; i += 4) {
          if (px[i]! < 90) continue; // 背景的紅色是 0
          const x = (i / 4) % 200;
          const y = Math.floor(i / 800);
          left = Math.min(left, x);
          right = Math.max(right, x);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
        return right < 0 ? null : { x: (left + right) / 400, height: (bottom - top) / 400, bottom: bottom / 400 };
      });
    };

    // 自拍預覽是鏡像的：在畫面上往左拖，照片裡是往右
    const view = page.viewportSize()!;
    await page.mouse.move(view.width * 0.5, view.height * 0.4);
    await page.mouse.down();
    await page.mouse.move(view.width * 0.68, view.height * 0.4, { steps: 5 });
    await page.mouse.up();
    await shutter.click();
    const first = (await saved())!;
    expect(first.x).toBeGreaterThan(0.4);
    expect(first.x).toBeLessThan(0.6);

    // 編輯時仍可調整，照片跟著更新
    await page.getByRole('button', { name: '放大卡尼' }).click();
    await page.getByRole('button', { name: '放大卡尼' }).click();
    const bigger = (await saved())!;
    expect(bigger.height).toBeGreaterThan(first.height * 1.2);

    // 相簿照片是 3:4、上下留白：預覽裡腳的位置要和存下來的照片一致
    await page.getByRole('button', { name: '‹ 重拍' }).click();
    const green = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 540;
      c.height = 720;
      const g = c.getContext('2d')!;
      g.fillStyle = '#00c000';
      g.fillRect(0, 0, 540, 720);
      return c.toDataURL('image/png').split(',')[1]!;
    });
    await page.locator('input[type=file]').setInputFiles({ name: 'green.png', mimeType: 'image/png', buffer: Buffer.from(green, 'base64') });
    await expect(page.getByText('這張照片沒有偵測到人臉')).toBeVisible();
    const photoBox = (await page.getByLabel('照片編輯區，可拖曳與縮放').boundingBox())!;
    const kaniBox = (await page.locator('canvas.kani').boundingBox())!;
    const feet = (kaniBox.y + kaniBox.height * (1.25 / 1.45) - photoBox.y) / photoBox.height;
    expect(Math.abs((await saved())!.bottom - feet)).toBeLessThan(0.05);

    await kani.click();
    expect(await saved()).toBeNull();
    expect(errors).toEqual([]);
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
