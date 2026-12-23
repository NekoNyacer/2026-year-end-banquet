# 卡尼 3D 素材

來源：`G:\我的雲端硬碟\尾牙工作\小羊threejs_1218\StarSheep_web_threejs_1218.zip`（只取主角）。

- `models/starsheep.glb`：素材包的 `starsheep.glb`（meshopt 壓縮幾何＋WebP 貼圖），
  **但動畫換成 `starsheep_debug.glb` 的未壓縮關鍵影格**。
  素材包壓縮版把骨頭旋轉量化成 16-bit，網頁上看起來卡尼會「微微抖動」
  （實測 idle 每格骨頭位置的二階差分是未壓縮版的約 10 倍，耳朵最大 9.5 mm／格）。
  換掉後與未壓縮版逐格一致，檔案從 1.53 MB 變 1.68 MB。
  重新產生：`scripts/kani-fix-anim.mjs <starsheep.glb> <starsheep_debug.glb> <輸出.glb>`
  （需要 @gltf-transform/core、@gltf-transform/extensions、meshoptimizer，臨時裝在別的資料夾即可）。
- `faces/*.webp`：13 種表情，**只有臉部那一塊**（flipY=false、sRGB）。身體貼圖固定用模型內建的開心版，
  網頁換表情只把臉部小圖蓋到 `manifest.json` 的 `face_rect` 位置（素材包原本是每個表情一張整身貼圖，
  彼此只有臉不同；整張抽換在貼圖下載完之前整隻會變黑）。
  重新產生：`python scripts/kani-face-patches.py <整身貼圖資料夾>`
  （用素材包的 `build/textures_src/host/` 無損 PNG；需要 pillow、numpy）。
- 身體貼圖（2048×2048）內嵌在 `models/starsheep.glb`。要改圖：改 `art/kani/body.png`（無損原圖，不會部署），
  再執行 `python scripts/kani-body-texture.py` 塞回模型。臉部範圍（`face_rect`）會被臉部小圖蓋住，要改臉請改 `faces/*.webp`。
  想在模型上直接畫：Blender 開 `art/kani/paint.blend` 切到 Texture Paint 分頁，畫完在圖片視窗按 Alt+S 存回 `body.png`。
  重跑 `kani-fix-anim.mjs` 產生的模型帶的是素材包原版貼圖，之後要再執行一次 `kani-body-texture.py`。
- `manifest.json`：素材包 manifest 的主角部分（動作名稱、秒數、表情），外加腳本寫入的 `texture_size`、`face_rect`。
- 模型、身體貼圖或臉部小圖換過之後，執行 `node scripts/kani-render-stills.mjs` 重畫 `../img` 的靜態圖（表情、動作、造型細節）和頭像 `../../img/sheep-face.webp`，
  並視需要更新 `../img/palette.json` 的配色色票。
