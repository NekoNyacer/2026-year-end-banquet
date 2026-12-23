/**
 * 用網頁上的 3D 卡尼（同一個模型、貼圖、燈光）重畫角色介紹頁的靜態圖（去背）：
 * 正面圖 turnaround_front.webp（900×1200）和四張局部特寫 detail_*.webp（600×600，從同一個正面裁出來）。
 * still_expr_*.webp、still_pose_*.webp（1520×1200）：角色介紹頁的「靜態」，全身＋影子，鏡頭和頁面上的 3D 相同。
 * expr_*.webp（192×192，半身）與 pose_*.webp（192×235，全身）：挑表情／動作的小圖。清單讀 kani.json。
 * 頭像 assets/img/sheep-face.webp（頁首與主舞台的「角色介紹」入口）：只留頭部，固定輸出到這個位置；有指定輸出資料夾時放在該資料夾。
 * 模型、貼圖或臉部小圖換過之後重跑一次：node scripts/kani-render-stills.mjs [輸出資料夾]
 * 鏡頭改過的話，標記點位置（profile.ts 的 SPOTS）也要跟著對。
 * 需要 e2e 的 playwright 和本機的 Chrome（或用 CHROME_PATH 指定）。
 */
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const src = join(root, 'apps/web/src');
const out = process.argv[2] ?? join(src, 'assets/kani/img');
const { build } = createRequire(import.meta.url)('esbuild');
const { chromium } = createRequire(join(root, 'e2e/package.json'))('@playwright/test');

const W = 900;
const H = 1200;
const SCALE = 3; // 先畫大張再縮小，邊緣才平滑
const EXPRESSION = 'happy';
/** 每張圖取正面圖的哪一塊 [x, y, 寬, 高]（正面圖的 px）與輸出尺寸 */
const SHOTS = [
  { file: 'turnaround_front.webp', area: [0, 0, W, H], size: [W, H] },
  { file: 'detail_medallion.webp', area: [329, 525, 240, 240], size: [600, 600] },
  { file: 'detail_ear.webp', area: [612, 148, 240, 240], size: [600, 600] },
  { file: 'detail_wool.webp', area: [330, 92, 170, 170], size: [600, 600] },
  { file: 'detail_cuff.webp', area: [640, 545, 250, 250], size: [600, 600] },
];

const doc = JSON.parse(await readFile(join(src, 'assets/content/kani.json'), 'utf8'));
/** 身體會偏向一邊的動作，畫面中心跟著移（公尺） */
const POSE_X = { peek: -0.13, bow: -0.07, point_right: -0.05, wave_right: 0.07 };
/** 小圖：稍微側一點的角度；center＝畫面中心（公尺），height＝畫面高度涵蓋的公尺數 */
const STILLS = [
  ...doc.expressions.map((e) => ({ file: `expr_${e.key}.webp`, clip: 'idle', expression: e.key, size: [192, 192], center: [0, 0.65], height: 0.92 })),
  ...doc.poses.map((p) => ({ file: `pose_${p.key}.webp`, clip: p.key, expression: p.expression ?? EXPRESSION, size: [192, 235], center: [POSE_X[p.key] ?? 0, 0.55], height: 1.22 })),
];
const AZIMUTH = 0.35;
/** 角色介紹頁的「靜態」：和 kani-viewer.ts 的 3D 預設視角相同；涵蓋範圍（公尺）對應 profile.css 的 .still */
const FULL = {
  shots: [
    ...doc.expressions.map((e) => ({ file: `still_expr_${e.key}.webp`, clip: 'idle', expression: e.key })),
    ...doc.poses.map((p) => ({ file: `still_pose_${p.key}.webp`, clip: p.key, expression: p.expression ?? EXPRESSION })),
  ],
  size: [1520, 1200],
  height: 1.5,
  centerY: 0.545, // 取景範圍 -0.08～1.17 的中間
  polar: 1.4,
  distance: 2.6, // 手機上的鏡頭距離大約是這樣，透視才會一致
  shadow: 0.18,
};

const FACE = { file: 'sheep-face.webp', expression: 'wink', width: 460 };

const bundle = await build({
  stdin: { contents: `import { KaniViewer } from './app/pages/profile/kani-viewer'; window.KaniViewer = KaniViewer;`, resolveDir: src, loader: 'ts' },
  bundle: true,
  write: false,
  format: 'iife',
  target: 'es2022',
});

const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/') return res.setHeader('Content-Type', 'text/html').end('<!doctype html><script src="/bundle.js"></script>');
  if (path === '/bundle.js') return res.setHeader('Content-Type', 'text/javascript').end(bundle.outputFiles[0].text);
  const file = normalize(join(src, path));
  const body = file.startsWith(join(src, 'assets')) ? await readFile(file).catch(() => null) : null;
  if (!body) return res.writeHead(404).end();
  res.end(body);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(e));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const images = await page.evaluate(
    async ({ W, H, SCALE, EXPRESSION, SHOTS, STILLS, AZIMUTH, FULL, FACE }) => {
      const v = await window.KaniViewer.createStill();
      await v.setExpression(EXPRESSION);
      v.mixer.stopAllAction(); // 不播動作＝雙手張開的站姿
      v.scene.traverse((o) => {
        if (o.material?.type === 'ShadowMaterial') o.visible = false; // 正面圖不要地上的影子
      });
      const cam = v.camera;
      cam.fov = 14; // 長鏡頭，正面比例比較不變形
      cam.aspect = W / H;
      const mid = 0.5;
      const height = 1.22; // 畫面高度涵蓋的公尺數
      cam.position.set(0, mid, height / 2 / Math.tan((cam.fov * Math.PI) / 360));
      cam.lookAt(0, mid, 0);
      const shoot = ([w, h], scale = SCALE) => {
        v.renderer.setSize(w * scale, h * scale, false);
        v.renderer.render(v.scene, cam);
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const g = c.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(v.renderer.domElement, 0, 0, w, h);
        return c.toDataURL('image/webp', 0.9);
      };
      const images = {};
      for (const { file, area, size } of SHOTS) {
        cam.setViewOffset(W, H, ...area);
        images[file] = shoot(size);
      }
      cam.clearViewOffset();
      for (const { file, clip, expression, size, center, height } of STILLS) {
        await v.renderStill(clip, expression); // 擺姿勢、換臉（停在動作最好看的那一格）
        const dist = height / 2 / Math.tan((cam.fov * Math.PI) / 360);
        cam.aspect = size[0] / size[1];
        cam.updateProjectionMatrix();
        const [x, z] = [center[0] * Math.cos(AZIMUTH), -center[0] * Math.sin(AZIMUTH)]; // 沿著畫面的左右方向移
        cam.position.set(x + dist * Math.sin(AZIMUTH), center[1] + dist * 0.1, z + dist * Math.cos(AZIMUTH));
        cam.lookAt(x, center[1], z);
        images[file] = shoot(size);
      }
      v.scene.traverse((o) => {
        if (o.material?.type !== 'ShadowMaterial') return;
        o.visible = true;
        o.material.opacity = FULL.shadow;
      });
      cam.fov = (2 * Math.atan(FULL.height / 2 / FULL.distance) * 180) / Math.PI;
      cam.aspect = FULL.size[0] / FULL.size[1];
      cam.updateProjectionMatrix();
      cam.position.setFromSphericalCoords(FULL.distance, FULL.polar, 0);
      cam.position.y += FULL.centerY;
      cam.lookAt(0, FULL.centerY, 0);
      for (const { file, clip, expression } of FULL.shots) {
        await v.renderStill(clip, expression);
        images[file] = shoot(FULL.size, 2);
      }

      // 頭像：只留骨架權重在頭、脖子、耳朵的面（最後才做，會改到模型）
      await v.setExpression(FACE.expression);
      v.mixer.stopAllAction();
      v.scene.traverse((o) => {
        if (!o.isMesh) return;
        if (!o.isSkinnedMesh) return void (o.visible = false); // 地面、勳章
        const { index, attributes } = o.geometry;
        const inHead = (i) => {
          let sum = 0;
          for (let k = 0; k < 4; k++) {
            const bone = o.skeleton.bones[attributes.skinIndex.getComponent(i, k)].name;
            if (/(Neck|Head|LeftEar|RightEar)$/.test(bone)) sum += attributes.skinWeight.getComponent(i, k);
          }
          return sum > 0.5;
        };
        const kept = [];
        for (let i = 0; i < index.count; i += 3) {
          const tri = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
          if (tri.every(inHead)) kept.push(...tri);
        }
        o.geometry.setIndex(kept);
      });
      cam.fov = 14;
      cam.aspect = 1.2;
      cam.updateProjectionMatrix();
      cam.position.set(0, 0.77, 0.375 / Math.tan((7 * Math.PI) / 180));
      cam.lookAt(0, 0.77, 0);
      v.renderer.setSize(1800, 1500, false);
      v.renderer.render(v.scene, cam);
      const big = document.createElement('canvas');
      big.width = 1800;
      big.height = 1500;
      const bg = big.getContext('2d');
      bg.drawImage(v.renderer.domElement, 0, 0);
      const px = bg.getImageData(0, 0, 1800, 1500).data;
      let [l, r, t, b] = [1800, 0, 1500, 0];
      for (let i = 3; i < px.length; i += 4) {
        if (px[i] < 8) continue;
        const x = ((i - 3) / 4) % 1800;
        const y = Math.floor((i - 3) / 4 / 1800);
        [l, r, t, b] = [Math.min(l, x), Math.max(r, x + 1), Math.min(t, y), Math.max(b, y + 1)];
      }
      const face = document.createElement('canvas');
      face.width = FACE.width;
      face.height = Math.round((FACE.width * (b - t)) / (r - l));
      const fg = face.getContext('2d');
      fg.imageSmoothingQuality = 'high';
      fg.drawImage(big, l, t, r - l, b - t, 0, 0, face.width, face.height);
      images[FACE.file] = face.toDataURL('image/webp', 0.9);
      return images;
    },
    { W, H, SCALE, EXPRESSION, SHOTS, STILLS, AZIMUTH, FULL, FACE },
  );
  for (const [file, url] of Object.entries(images)) {
    const dir = file === FACE.file && !process.argv[2] ? join(src, 'assets/img') : out;
    await writeFile(join(dir, file), Buffer.from(url.split(',')[1], 'base64'));
  }
  console.log(`已輸出 ${Object.keys(images).length} 張 → ${out}`);
} finally {
  await browser.close();
  server.close();
}
