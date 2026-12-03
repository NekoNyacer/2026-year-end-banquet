# 2027 尾牙互動網頁｜夢想嘉年華

手機掃 QR Code 免登入開啟的活動網頁：節目表、菜單、中獎名單、吉祥物相框拍照、賓果遊戲。前端 Angular + Ionic + DaisyUI，部署在 Firebase Hosting；賓果後端跑在家用電腦，經 Cloudflare 具名通道對外。

- 規格：[docs/SPEC.md](docs/SPEC.md)
- 實作決策與規格差異：[docs/decisions.md](docs/decisions.md)
- 後端部署與活動當天操作：[deploy/runbook.md](deploy/runbook.md)
- 活動後收尾：[docs/teardown.md](docs/teardown.md)

## 專案結構

```text
apps/web/            Angular 22 + Ionic 9（骨架）+ DaisyUI 5 / Tailwind 4（元件）
apps/game-server/    Node 26：WebSocket、SQLite（better-sqlite3）、/status、/healthz
packages/game-engine 純 TypeScript 賓果引擎（無 I/O；RNG、時鐘注入；可快照還原）
packages/shared/     前後端共用：協定型別、常數、轉盤數學（reel.ts）、zod 驗證
firebase/            Hosting 設定、Firestore 規則與規則測試（獨立套件）
e2e/                 Playwright 手機 viewport E2E（獨立套件，在 Docker 裡跑）
deploy/              docker-compose、.env.example、runbook
scripts/             loadtest.ts（壓測）、make-placeholder-frame.ts（相框 placeholder）
design/              Figma 截圖、素材裁切腳本、主辦方原始 SVG
```

## 快速開始（本機）

需要 Node 22 以上（開發時使用 Node 26）。

```bash
npm install

# 遊戲後端（另開一個終端機）
cp apps/game-server/.env.example apps/game-server/.env
npm run dev:server            # ws://localhost:8787/ws
#   或用 Docker（與正式部署同一個映像）：
#   cd deploy && docker compose -p yearend-dev --env-file ../apps/game-server/.env -f docker-compose.yml -f docker-compose.local.yml up -d --build game-server

# 前端
npm run dev:web               # http://localhost:4200
```

| 頁面 | 網址 |
| --- | --- |
| 大門（QR Code 入口） | `/` |
| 園區地圖（功能首頁） | `/map` |
| 節目表／菜單／中獎名單 | `/schedule`、`/menu`、`/winners` |
| 吉祥物拍照 | `/photo` |
| 賓果（玩家） | `/bingo` |
| 賓果主持台（ADMIN_TOKEN） | `/host` |
| 賓果大螢幕（唯讀，16:9） | `/display` |
| 中獎名單後台（Google 登入） | `/staff` |

## 指令

| 指令 | 說明 |
| --- | --- |
| `npm test` | 全部單元／整合測試（shared、engine、server、web） |
| `cd e2e && npm run test:docker` | 手機 viewport E2E：在 Docker 裡用 Android Chrome 與 iPhone WebKit 跑（自動以 e2e 設定建置前端；報告在 `e2e/playwright-report/`） |
| `cd firebase && npm run test:docker` | Firestore 規則測試（Docker 映像內含 Java，本機不必安裝） |
| `npm run typecheck` | 全部型別檢查 |
| `npm run build:web` | 前端正式建置 → `apps/web/dist/web/browser` |
| `npm run build:server` | 後端打包 → `apps/game-server/dist/server.mjs` |
| `npx tsx scripts/loadtest.ts --help` | 賓果壓測 |
| `npx tsx scripts/make-placeholder-frame.ts` | 重新產生相框 placeholder |
| `python design/extract_assets.py` | 從 Figma 1x 匯出重新裁切插圖（需 Pillow、numpy） |
| `cd firebase && npm install && npm test` | Firestore 規則測試（本機已有 Java 21+ 時） |
| `node apps/game-server/tools/db.mjs backup\|list\|reset\|restore` | 資料庫維運（Docker 用法見 runbook §5、§6） |

## 進度（規格 §10）

| 階段 | 狀態 | 驗證 |
| --- | --- | --- |
| P0 骨架 | 完成 | 正式建置無警告；手機 viewport 截圖檢查 |
| P1 資訊頁 | 完成 | 節目表、菜單、Service Worker、預算（首頁 initial 傳輸約 156 kB） |
| P2 中獎名單 | 完成 | 前端測試：編碼偵測、CSV 驗證、搜尋篩選、匯出；Firestore 規則測試 6 個（Docker 內 Emulator）通過；E2E：示範資料、搜尋、篩選、更新失敗保留舊名單、首次載入失敗、冷卻 |
| P3 拍照 | 完成（未實機） | 座標計算單元測試；E2E：相機不可用 → 相簿假圖片 → 編輯 → 下載 1080×1440 JPEG；**iOS/Android 實機矩陣待測** |
| P4 引擎 | 完成 | shared 9、engine 42 個測試通過 |
| P5 後端 | 完成 | server 整合測試 12 個通過（含重啟還原、Origin、限速、鎖定）；Docker 映像建置、啟動、健康檢查 |
| P6 賓果前端 | 完成 | E2E：主持台建回合 → 2 支手機加入 → 前 5 次轉盤由按停者按停，檢查「按下當下畫面上的號碼＝開出的號碼＝所有畫面的號碼」→ 連線 → 提交 → 驗證碼 |
| P7 部署與壓測 | 部分 | Docker（Windows Docker Desktop）1,000 人：draw 廣播 p95 115–260 ms、`docker compose restart` 後 30 秒內 1,000/1,000 重連；備份／清空／還原工具實測；**通道實測、拔線演練未做** |
| P8 驗收 | 部分 | Playwright E2E 16 個（8 情境 × Android Chrome、iPhone WebKit）；**實機矩陣未做** |

測試數字（2026-12-03）：單元／整合 shared 9、game-engine 42、game-server 12、web 28，共 91 個；Firestore 規則 6 個；E2E 16 個。

## 改內容與素材

- **節目表／菜單**：改 `apps/web/src/assets/content/schedule.json`、`menu.json` 後重新部署（目前為明顯假資料「範例節目 A」）。
- **外觀**：DaisyUI 主題在 `apps/web/src/styles.css` 的 `@plugin 'daisyui/theme'`（主題名 `carnival`）；顏色取自 Figma。
- **插圖（請換成高解析版）**：在 Figma 桌面版選取 Assets 框架中的圖層 → Export PNG **@3x**，以下列檔名覆蓋 `apps/web/src/assets/img/`：

  | 檔名 | 圖層 |
  | --- | --- |
  | `logo-sign.png` | 夢想嘉年華招牌 |
  | `carousel.png` | 旋轉木馬 |
  | `ferris-wheel.png` | 摩天輪 |
  | `balloon.png` | 熱氣球 |
  | `sheep-cloud-a/b/c.png` | 三隻羊雲 |
  | `signpost.png` | 路標 |
  | `gate.png` | 「大門-首頁」整個畫面（402×874 的 3 倍） |

- **相框**：在 `apps/web/src/assets/frames/` 放透明 PNG 或 SVG（1080×1440），並在 `frames.json` 的 `frames` 陣列加一筆（`id`、`name`、`src`、`output`）；有多個時使用者在拍照頁左右滑動切換。SVG 匯出注意事項見 decisions D12。目前 `yangji-1.png`、`yangji-2.svg` 都是 PLACEHOLDER。
- **賓果難度**：後端環境變數 `REEL_ITEM_MS`、`REEL_WOBBLE`、`REEL_PERIOD_MS`（見 decisions §2）。

## 外部設定（只能由帳號擁有者完成，規格 §11.1）

1. **Firebase**：建立專案（Spark 方案，不綁計費）→ 啟用 Hosting、Firestore、Authentication（Google 登入）→ 取得 web app 的 `firebaseConfig`，填入 `apps/web/src/environments/environment.base.ts`。把 `firebase/.firebaserc.example` 複製為 `.firebaserc` 並填專案 ID。
2. **管理者 UID**：請工作人員登入 `/staff` 一次，畫面會顯示 UID → 填入 `firebase/firestore.rules` → `cd firebase && npm run deploy:rules`。
3. **Cloudflare**：建立具名通道與 Public Hostname（遊戲網域）→ 取得 `TUNNEL_TOKEN`。步驟見 runbook §2。
4. **環境變數**：`deploy/.env`（由 `.env.example` 複製）：`ADMIN_TOKEN`（32 字元以上隨機字串）、`ALLOWED_ORIGINS`（Firebase Hosting 網域）、`TUNNEL_TOKEN`。前端 `environment.base.ts` 的 `gameHttpUrl`、`gameWsUrl`、`shortUrl`。
5. **家用電腦**：安裝 Docker、關閉睡眠與自動更新重開機等（runbook §1、§4）。
6. **部署前端**：`npm run build:web` → `cd firebase && npm install && npm run deploy:hosting`。

## Open Items

**待主辦方確認（規格 §11.2）**

- [ ] 活動正式名稱；節目與上菜內容與截止日
- [ ] 素材與字型授權是否涵蓋網頁與照片；吉祥物獨立圖層（相框用）
- [ ] 賓果參數：格數與號碼範圍、每回合名額與獎項、連線數、是否每人一場只能得獎一次（目前開啟）、桌號是否必填（目前選填）
- [ ] 賓果得獎者是否併入中獎名單頁（目前不併入，可匯出 CSV）
- [ ] 後台管理帳號與 UID、CSV 欄位定案、主持人與賓果操作人員
- [ ] 公開姓名與完整員工編號、照片內部使用與保存期限的公司規定
- [ ] 照片收件工具與網址（`features.photoShare` 目前關閉）
- [ ] 家用電腦作業系統與網路規格、遊戲網域、短網址
- [ ] 實機測試要涵蓋的內建瀏覽器（如 LINE）
- [ ] 活動後資料刪除範圍與負責人

**尚未完成的實作／驗證**

- [ ] 高解析插圖：Figma 免費方案的 MCP 額度用完，目前為 1x 裁切（見上方「插圖」）
- [ ] 菜單頁的 Figma 設計未取得，版面比照節目表
- [ ] 實機矩陣：iOS Safari、Android Chrome、LINE 內建瀏覽器的相機、儲存、WebSocket、Service Worker（E2E 的 WebKit 是 Linux 版，只能近似 iOS Safari；相機也只測了「不可用 → 改選相簿」）
- [ ] 實機確認轉盤流暢度與按停手感（特別是較舊的手機；E2E 在軟體繪圖的 WebKit 中曾出現畫面落後近 0.9 秒、超過伺服器容許範圍而被夾值）
- [ ] 經 Cloudflare 通道的實際壓測與拔線演練
- [ ] 轉盤難度實測調參（找幾位同事試按）
