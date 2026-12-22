# 卡尼 3D 素材

來源：`G:\我的雲端硬碟\尾牙工作\小羊threejs_1218\StarSheep_web_threejs_1218.zip`（只取主角）。

- `models/starsheep.glb`：素材包的 `starsheep.glb`（meshopt 壓縮幾何＋WebP 貼圖），
  **但動畫換成 `starsheep_debug.glb` 的未壓縮關鍵影格**。
  素材包壓縮版把骨頭旋轉量化成 16-bit，網頁上看起來卡尼會「微微抖動」
  （實測 idle 每格骨頭位置的二階差分是未壓縮版的約 10 倍，耳朵最大 9.5 mm／格）。
  換掉後與未壓縮版逐格一致，檔案從 1.53 MB 變 1.68 MB。
  重新產生：`scripts/kani-fix-anim.mjs <starsheep.glb> <starsheep_debug.glb> <輸出.glb>`
  （需要 @gltf-transform/core、@gltf-transform/extensions、meshoptimizer，臨時裝在別的資料夾即可）。
- `faces/*.webp`：13 種表情（整張身體貼圖，flipY=false、sRGB）。
  2026-12-22 換成新造型（深藍外衣＋金星、紅披風、奶油色羊毛），模型內嵌貼圖與下巴羊毛色（ChinFleece）同步更新。
- `manifest.json`：素材包 manifest 的主角部分（動作名稱、秒數、表情）。
