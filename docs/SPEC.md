# 2027 尾牙互動網頁｜實作規格書

> 版本 1.0｜2026-12-02｜讀者：Claude Code（實作者）、專案負責人（驗收者）
> 依據：《尾牙互動網頁企劃書》v1.0 及其後的討論決策。企劃書談「做什麼、為什麼」，本文件談「怎麼做、做到什麼算完成」。兩者衝突時以本文件為準，並回報差異。

---

## 0. 給 Claude Code 的使用說明

**標記說明**

- **[決定]**：使用者或企劃書已確認，照做。
- **[建議]**：本文件提出的預設值，可依實作情況調整，但須記入 `docs/decisions.md`。
- **[待確認]**：需主辦方提供。先用文中預設值或 placeholder 完成實作，並列入 README 的 Open Items。

**硬性規則**

1. 零預算：不得引入需付費或需綁定信用卡的服務、套件或 API。遇到非付費不可的做法，停下來回報，不要自行繞過。
2. 不 commit 任何金鑰、Token 或 `.env`，只提交 `.env.example`。
3. 節目、菜單、名單等內容在主辦方提供前一律使用明顯的假資料（如「範例節目 A」），不得寫成看似真實的內容。
4. 遊戲後端不得儲存員工編號或其他可識別個資，只存暱稱與桌號。
5. Firebase、Cloudflare、網域等外部帳號設定無法由你代做，清單見 §11.1。實作時以環境變數與文件預留。
6. 每個階段（§10）完成後執行該階段的測試並更新 README，不要在未驗證的程式上繼續堆疊。
7. 版本以實作當下的穩定版為準（用 `npm view <pkg> version` 確認），不要憑記憶固定版本號。

---

## 1. 專案概要與範圍

- 活動：2027-01-15，約 1,000 人，手機掃 QR Code 免登入開啟。
- 保留期：活動後保留 7 天（至 2027-01-22）供查閱，之後匯出並關閉。
- 預算：零雲端費用為優先，不綁定計費。

### 1.1 範圍內

| # | 功能 | 一句話說明 |
| --- | --- | --- |
| 1 | 活動首頁 | 功能入口、短網址、賓果狀態 |
| 2 | 節目表 | 靜態 JSON 顯示 |
| 3 | 菜單 | 靜態 JSON 顯示 |
| 4 | 中獎名單 | 參與者手動更新；工作人員以 CSV 預覽、逐輪發布 |
| 5 | 羊吉祥物相框拍照 | 純前端 canvas 合成，不上傳 |
| 6 | 自願分享照片 | 僅外連主辦方既有收件管道，預設關閉 |
| 7 | 賓果遊戲 | 手機賓果＋轉盤抽號，家用後端經 Cloudflare Tunnel 提供 |

### 1.2 範圍外（本版不做）

- **三地（北中南）會場互動玩法**：包含各會場分隊或對戰、跨會場排行榜、跨會場留言等加購互動。系統不含「會場」概念：賓果只有單一場次，所有手機同場。活動雖為三地連線，`/display` 只是唯讀網址，各會場投影同一網址即可，不需任何會場專屬邏輯。
- AI 照片裝扮（企劃書的加購方案，不納入基本版）。
- 伺服器端照片儲存、公開相簿。
- 參與者登入、即時推播中獎名單。

---

## 2. 決策彙整

| 主題 | 決策 | 狀態 |
| --- | --- | --- |
| 前端框架 | Angular + Ionic，手機優先 | [決定]（使用者偏好） |
| 前端託管 | Firebase Hosting（Spark 方案，不綁計費） | [決定]（企劃書） |
| 節目表、菜單 | 靜態 JSON；改內容＝重新部署 | [決定] |
| 中獎名單 | Firestore 單一已發布文件；工作人員 Google 登入後台；參與者手動更新；完整顯示姓名與員工編號 | [決定] |
| 拍照 | 純前端 2D 相框合成，可自動偵測人臉並疊加小羊頭套 | [決定] |
| 照片分享 | 自願；外連既有收件管道；不自建儲存 | [決定]（收件工具 [待確認]） |
| 賓果玩法 | 玩家連成線才按「賓果」提交，由伺服器驗證；轉盤由隨機一位玩家（不一定是主持人）按停，決定下一個號碼 | [決定] |
| 遊戲後端 | 家用電腦跑 Node 後端，經 Cloudflare 具名通道對外；只負責賓果 | [決定] |
| 資訊頁與家用後端 | 資訊頁與名單不依賴家用後端；家用後端中斷時只有賓果暫停 | [決定] |
| 後端備案 | 遊戲引擎寫成與傳輸層無關的純 TypeScript，必要時可移植到 Cloudflare Durable Objects | [建議] |
| 三地互動、AI 裝扮 | 移出範圍 | [決定] |

---

## 3. 系統架構

```text
參與者手機（Angular + Ionic SPA）
  ├─ HTTPS ─▶ Firebase Hosting：SPA、content/*.json、相框素材
  ├─ HTTPS ─▶ Firestore：讀 winners_published/current（手動更新）
  └─ WSS ───▶ Cloudflare 邊緣 ══ Tunnel ══▶ 家用電腦 game-server（賓果、轉盤）

工作人員
  ├─ /staff：Google 登入 ─▶ Firestore（CSV 預覽、發布、撤回、匯出）
  └─ /host ：ADMIN_TOKEN ─▶ WSS game-server（賓果控制台）

大螢幕 /display ─▶ WSS game-server（唯讀）
```

### 3.1 降級行為

| 故障 | 影響範圍 | 預期行為 |
| --- | --- | --- |
| 家用電腦、網路或通道中斷 | 僅賓果 | 前端顯示「遊戲暫停，其他功能不受影響」，背景持續重連；主持人改口頭進行 |
| game-server 重啟 | 賓果短暫中斷 | 從 SQLite 還原狀態，客戶端自動重連並同步 |
| Firebase 不可用或額度用盡 | 中獎名單 | 顯示最後成功取得的版本與時間；現場公告為準 |
| 手機網路不穩 | 視情況 | 已載入的靜態頁可由 service worker 快取顯示；名單與遊戲需連線 |

---

## 4. Repo 結構與技術選型

```text
yearend-party/
├─ apps/
│  ├─ web/            Angular + Ionic
│  └─ game-server/    Node.js + TypeScript：WebSocket 傳輸、SQLite 持久化
├─ packages/
│  ├─ game-engine/    純 TS 遊戲邏輯（無 I/O；RNG 與時鐘由外部注入）
│  └─ shared/         協定型別與常數（前後端共用）
├─ firebase/          firebase.json、firestore.rules、firestore.indexes.json
├─ deploy/            docker-compose.yml、.env.example、runbook.md
├─ scripts/           loadtest.ts、make-placeholder-frame.ts
└─ docs/              SPEC.md（本文件）、decisions.md、teardown.md
```

| 項目 | 選擇 | 狀態 |
| --- | --- | --- |
| 套件管理 | npm workspaces | [建議] |
| 語言 | TypeScript（strict） | [建議] |
| 前端 | Angular（standalone components、signals）、`@ionic/angular` | [決定] |
| 後端 | Node.js LTS、`ws`（關閉 `perMessageDeflate`）、`zod` 驗證訊息 | [建議] |
| 持久化 | `better-sqlite3`（WAL 模式） | [建議] |
| 其他函式庫 | `qrcode`（大螢幕與加入 QR）、`papaparse`（CSV） | [建議] |
| Firebase | modular SDK；參與者端讀名單用 `firebase/firestore/lite` 以縮小體積 | [建議] |
| 測試 | Vitest（engine、server、shared）、Angular 預設測試、Playwright（手機 viewport E2E）、Firebase Emulator（rules） | [建議] |

---

## 5. 前端規格（apps/web）

### 5.1 全域要求

- 語系 `zh-Hant-TW`；字級 ≥ 16px；可點擊區 ≥ 44px；直式優先；不自動播放影音。
- 不被搜尋引擎索引：每頁 `<meta name="robots" content="noindex">`，Hosting 回應加 `X-Robots-Tag: noindex`。
- 所有路由 lazy-load。Firebase SDK 只在 `/winners`、`/staff` 載入；Auth 只在 `/staff` 載入。
- 效能預算 [建議]：首頁首次傳輸量 ≤ 1 MB（含圖片），於 `angular.json` 設定 budgets；圖片壓縮並使用現代格式。
- Angular Service Worker：預快取 app shell 與素材；`content/*.json` 採「優先網路、失敗用快取」。提供「有新版本」提示，但**部署凍結日（2027-01-12）後不再發版** [建議]。
- 設定集中於 `environment`：`gameWsUrl`、`gameHttpUrl`、`firebaseConfig`、`features.photoShare`（預設 `false`）、`photoShareUrl`、`event.date`、`event.closeDate`。

### 5.2 路由

| 路徑 | 說明 | 使用者 |
| --- | --- | --- |
| `/` | 首頁 | 全體 |
| `/schedule` | 節目表 | 全體 |
| `/menu` | 菜單 | 全體 |
| `/winners` | 中獎名單 | 全體 |
| `/photo` | 吉祥物相框 | 全體 |
| `/bingo` | 賓果（加入、卡片、按停、提交） | 玩家 |
| `/staff` | 中獎名單後台 | 工作人員（Google 登入） |
| `/host` | 賓果主持人控制台 | 主持人（ADMIN_TOKEN） |
| `/display` | 賓果大螢幕（唯讀） | 投影用 |

### 5.3 首頁

- 五個入口：節目表、菜單、中獎名單、吉祥物拍照、賓果。
- 賓果入口顯示狀態，取自 `GET {gameHttpUrl}/status`（逾時 3 秒）：未開放／等待中／進行中。取不到時顯示「目前未連線」，**不得阻擋其他功能**。
- 頁尾固定顯示短網址文字與「實際流程與中獎結果以現場公告為準」。

### 5.4 節目表與菜單

資料檔：`apps/web/src/assets/content/schedule.json`、`menu.json`（範例資料須為明顯假資料）。

```jsonc
// schedule.json
{
  "updatedAt": "2027-01-10T12:00:00+08:00",
  "note": "實際流程依現場安排為準",
  "items": [
    { "time": "18:00", "title": "範例節目 A", "desc": "" }
  ]
}

// menu.json
{
  "note": "實際上菜順序可能依現場調整",
  "dishes": [
    { "order": 1, "name": "範例菜色 A", "desc": "", "tags": ["素"] }
  ]
}
```

- 依 `time`／`order` 排序顯示；顯示 `note` 與 `updatedAt`。
- `tags` 只顯示資料中有的標註（素食、過敏等），不得自行推定。
- 需設定 JSON 的快取標頭為短時間（如 `max-age=60`），讓活動當天重新部署後能盡快生效 [建議]。

### 5.5 中獎名單（參與者端）

- 資料來源：Firestore 文件 `winners_published/current`，用 `getDoc` 讀取（一次刷新＝一次讀取）。
- 「更新名單」按鈕：點擊才讀取；冷卻 3 秒 [建議]；不使用即時監聽。
- 顯示：各批次標題、獎項、姓名、完整員工編號；`publishedAt`（資料發布時間）與「最後成功更新時間」。
- 搜尋：依姓名或員工編號在前端過濾（員工編號一律當字串處理）。
- 快取：成功取得的版本存 `localStorage`（以 try/catch 包覆）。
- 錯誤情境（依企劃書 4.4）：
  - 更新失敗且有舊版：顯示舊版，並標示「可能不是最新結果」與最後成功時間。
  - 更新失敗且從未成功：顯示「無法載入」與網路提示。
- 固定提示：中獎結果與領獎方式以現場公告為準。

### 5.6 工作人員後台（/staff）

流程：Google 登入 → 上傳 CSV → 驗證與預覽 → 命名批次 → 確認發布 → 批次管理（撤回）→ 匯出 → 稽核紀錄。

**CSV 規格**

- 表頭須為 `獎項,姓名,員工編號`；員工編號當文字處理，保留前導零。
- 編碼偵測：先以 UTF-8 解碼（去除 BOM）；若出現替代字元（�），改用 Big5（`TextDecoder('big5')`）重試；仍亂碼則拒絕並提示另存為 UTF-8。預覽畫面顯示偵測到的編碼。台灣 Windows 的 Excel 預設匯出常為 Big5，必須處理。
- 驗證：
  - **錯誤（阻擋發布）**：缺欄位、任一欄為空、單檔超過 2,000 列。
  - **警告（需勾選確認）**：同批次內員工編號重複、員工編號已存在於已發布名單。
- 預覽顯示筆數與完整內容。

**發布與撤回**

- 發布：在單一交易（或批次寫入）中，更新 `winners_published/current`（`version + 1`，附加該批次）並寫入一筆 `audit`。因為是單一文件寫入，參與者不會讀到半套名單。
- 撤回：重寫 `current`（不含該批次，`version + 1`）並寫 `audit`。
- 匯出：一鍵下載所有已發布名單為 CSV（UTF-8 含 BOM，便於 Excel 開啟）。
- 文件大小防護：`current` 接近 800 KB 時警告 [建議]（Firestore 單一文件上限為 1 MiB）。
- 權限：登入後若 UID 不在允許名單，畫面顯示「無權限」與該 UID，方便主辦方把 UID 加入 `firestore.rules` 後重新部署。

### 5.7 吉祥物相框拍照（/photo）

- 流程：拍照或選擇相片後進入編輯。相片可拖曳、雙指縮放，選用「小羊自由佈置」時也能逐個拖曳插圖和重設位置。
- 合成使用 `<canvas>`，依序繪製相片、小羊頭套、相框和可拖曳插圖，輸出 1080 × 1440 JPEG（品質約 0.9）。
- 「自動小羊頭套」預設開啟。相機預覽和相簿照片均在瀏覽器內偵測每張臉的輪廓，依個別臉型保留原始臉部，再用同一張羊毛素材覆蓋頭部周圍的頭髮和耳朵。偵測無法使用時仍可完成拍照和儲存。
- 羊毛外緣貼合每個人的頭型，裝飾羊耳依相鄰頭套和相框的透明區域各自調整大小與位置。空間不足時可省略單側裝飾耳，羊毛繼續覆蓋原本的耳朵。
- 相機：`getUserMedia`（需 HTTPS），預設前鏡頭，可切換；預覽可鏡像，**輸出不鏡像**，使相框文字不反向。
- 取得失敗（拒絕授權、不支援、內建瀏覽器限制）：改用 `<input type="file" accept="image/*">`，並提示「可改用手機預設瀏覽器開啟」。
- 儲存順序：支援 `navigator.canShare({files})` 時用 Web Share；否則 `<a download>`；iOS 再退而顯示圖片並提示長按儲存。
- 相框設定 `assets/frames/frames.json`（可多個，`src` 可為 PNG 或 SVG；多個時左右滑動切換，見 decisions D12）：

```json
{ "frames": [ { "id": "yangji-1", "name": "羊吉祥物", "src": "assets/frames/yangji-1.png", "output": { "w": 1080, "h": 1440 } } ] }
```

- 固定相框使用五款夢想嘉年華透明 PNG。可拖曳相框在 `frames.json` 額外設定 `stickers`，各插圖的 `x`、`y` 為左上角佔畫布寬、高的比例，`w` 為佔畫布寬度的比例。
- 全程不上傳任何照片。

### 5.8 自願分享照片

- 受 `features.photoShare` 控制，**預設關閉**。
- 開啟時，儲存完成後顯示「分享給主辦方」按鈕。點擊先顯示告知：用途為內部活動紀錄、僅指定工作人員可下載、線上保存七天後刪除、涉及其他入鏡者請先取得同意；確認後以新分頁開啟 `photoShareUrl`。
- 本系統不接收、不儲存照片。收件工具與網址 [待確認]。

### 5.9 賓果前端

**玩家（/bingo）**

1. 加入：輸入暱稱（1–12 字）與桌號（選填，[待確認]是否必填）。成功後把 `token` 存於 `localStorage`（try/catch），重新整理後自動以同一身分重連。
2. 等待：顯示「等待主持人開始」。
3. 進行中：顯示 5×5 卡片，已開出號碼自動標示；最近開出號碼與總數；一顆大的「賓果！」按鈕（常駐可按，由伺服器驗證）。
4. 被選為按停者：全螢幕「輪到你按停！」與大按鈕；若瀏覽器支援，短震動（`navigator.vibrate`，需保護性判斷）。
5. 結果：提交成功顯示名次與 4 碼驗證碼；失敗顯示原因與冷卻倒數。
6. 連線中斷：頂部橫幅顯示重連狀態；超過 30 秒顯示「遊戲暫停」。重連採指數退避加隨機抖動（1 秒起，上限 10 秒）。
7. (此條經審閱修正) 轉盤動畫需要實際輪播數字：收到 `draw` 訊息後，需要立即停轉，讓按停者有機會根據眼力與反應力，將下一個賓果號碼停在自己想要的數字上，但不要太容易讓按停者實現願望。

**主持人（/host）**

- 輸入 ADMIN_TOKEN（存 `sessionStorage`）。
- 功能：建立回合（標題、獎項、得獎名額、需連成幾條線）、開始回合、開始轉盤、強制停止、結束回合、暫停／繼續、結束場次；顯示在線人數、已開號碼、提交紀錄、得獎者；匯出結果 CSV。

**大螢幕（/display）**

- 16:9 橫向、大字、高對比。顯示：加入用 QR Code（前端以 `qrcode` 產生）、回合與獎項、目前號碼（大）、最近 10 個號碼、本輪按停者暱稱、得獎者（暱稱、桌號、名次）。唯讀、不需 token。

---

## 6. 中獎名單：Firestore 資料與規則

```text
winners_draft/{batchId}   { createdAt, createdBy, fileName, title, rows: [{prize, name, empId}] }
winners_published/current { version, publishedAt, updatedBy, batches: [{ batchId, title, publishedAt, rows: [{prize, name, empId}] }] }
audit/{autoId}            { at, uid, email, action: "publish"|"revoke"|"export", batchId, rowCount }
```

`firebase/firestore.rules` 範本（UID 於 §11.1 取得後填入）：

```text
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function isAdmin() {
      return request.auth != null
        && request.auth.uid in ['REPLACE_WITH_UID_1', 'REPLACE_WITH_UID_2'];
    }
    match /winners_published/{doc} {
      allow read: if true;
      allow write: if isAdmin();
    }
    match /winners_draft/{doc} {
      allow read, write: if isAdmin();
    }
    match /audit/{doc} {
      allow read, create: if isAdmin();
      allow update, delete: if false;
    }
    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

- 讀取量預估（企劃書免費額度每日 50,000 次讀取）：每次刷新讀取 1 份文件。1,000 人平均刷新不超過 20 次即約 2 萬次，仍留有餘裕；以實際使用數據複核。
- 必須有 Emulator 測試：未登入、一般登入者、授權管理者分別嘗試讀寫上列集合。

---

## 7. 賓果遊戲規格

### 7.1 角色

| 角色 | 身分驗證 | 權限 |
| --- | --- | --- |
| player | 加入時取得 `token`（隨機 128 bit），之後以 token 重連 | 查看自己的卡片、提交賓果、被選中時按停 |
| host | `ADMIN_TOKEN`（環境變數，常數時間比對） | 全部主持操作 |
| display | 無（唯讀） | 只收廣播，不能送指令 |

### 7.2 規則 [建議]（預設值皆可調，參數放在回合設定）

- 卡片：5×5，中央免費格；B/I/N/G/O 欄分別取 1–15、16–30、31–45、46–60、61–75 的不重複隨機號碼。格數與號碼範圍 [待確認]。
- 每個回合有：標題、獎項名稱、`winnerLimit`（得獎名額）、`linesRequired`（需連成幾條線，預設 1；橫、直、斜皆算）。
- 回合開始時，**為所有已註冊玩家各發一張新卡**；回合開始後才加入的人先觀戰，下一回合起有卡。斷線的已註冊玩家重連後取回自己的卡。
- 抽號：從該回合尚未開出的號碼中，由伺服器以 `crypto.randomInt` 隨機抽出。
- 按停者：從「已註冊、本回合有卡、最近一次心跳在兩個心跳週期內」的玩家中隨機挑一位；本場次已當過按停者的人先排除，全部當過才重置。主持人按下「開始轉盤」後產生一次轉盤（`spinId`）。
- 逾時：按停者 15 秒未按（`STOP_TIMEOUT_MS`）或在轉盤中斷線，伺服器自動抽號並標示 `by: "system"`；主持人也可「強制停止」。
- 提交（claim）：伺服器依該玩家的卡與已開號碼驗證。成功者依**伺服器處理順序**排名；達 `winnerLimit` 時回合自動結束。
- 每位玩家同一場次只能得獎一次（`oneWinPerSession`，預設開啟）[待確認]。
- 防濫用：無效提交後冷卻 10 秒；同一玩家累計無效提交 ≥ 5 次時，在主持人頁標記。
- 得獎者取得 4 碼驗證碼（回合內不重複），主持人頁可查詢，用於領獎時核對，防止截圖冒領。
- 號碼全部開完仍未結束：主持人手動結束回合。

### 7.3 回合狀態機

```text
(無回合) ─createRound→ PENDING ─startRound→ RUNNING ─closeRound/名額滿→ CLOSED
                                             │
                          RUNNING 內部：IDLE ─spin→ SPINNING ─stop/逾時→ IDLE
暫停（pause）可在 RUNNING 期間凍結 spin 與 claim，resume 後繼續
```

### 7.4 game-engine（packages/game-engine）

要求：純 TypeScript、無檔案與網路 I/O、`rng` 與 `now` 由外部注入，所有狀態可序列化。介面示意：

```ts
interface EngineDeps { rng: { int(maxExclusive: number): number }; now(): number }

interface Engine {
  registerPlayer(input: { nickname: string; table?: string }): { playerId: string; token: string };
  createRound(cfg: RoundConfig): Round;
  startRound(): void;                                   // 為所有已註冊玩家發卡
  spin(): { spinId: string; stopperId: string | null };
  stop(spinId: string, by: string | "system"): { seq: number; number: number };
  claim(playerId: string): ClaimResult;                 // ok | reason: NO_CARD|NO_LINE|COOLDOWN|ROUND_FULL|ALREADY_WON|NOT_RUNNING
  closeRound(): RoundResult;
  viewFor(playerId: string): PlayerView;
  snapshot(): EngineSnapshot;
}
// static restore(snapshot: EngineSnapshot, deps: EngineDeps): Engine
```

單元測試必須涵蓋：卡片欄位範圍與無重複、連線偵測（橫直斜、中央免費格、多條線）、抽號不重複與用盡、按停者選擇與排除規則、逾時處理、claim 的各種拒絕原因與冷卻、名額滿自動結束與順序、`snapshot`／`restore` 往返後行為一致。

### 7.5 WebSocket 協定（packages/shared）

- 端點：`wss://<gameHost>/ws`；訊息為 JSON，第一則必為 `hello`；協定版本 `v: 1`。單則訊息上限 4 KB；`zod` 驗證，不合法回 `error` 並忽略。
- 每 25 秒心跳（client 送 `ping`、server 回 `pong`），避免閒置連線被中間設備中斷。

```ts
type ClientMsg =
  | { t: "hello"; v: 1; role: "player"; token?: string; nickname?: string; table?: string }
  | { t: "hello"; v: 1; role: "host"; adminToken: string }
  | { t: "hello"; v: 1; role: "display" }
  | { t: "claim"; reqId: string }
  | { t: "stop"; reqId: string; spinId: string }
  | { t: "resync" }
  | { t: "ping" }
  | { t: "host"; reqId: string; cmd: HostCmd };

type HostCmd =
  | { op: "createRound"; title: string; prize?: string; winnerLimit: number; linesRequired: number }
  | { op: "startRound" } | { op: "spin" } | { op: "forceStop" } | { op: "closeRound" }
  | { op: "pause" } | { op: "resume" } | { op: "endSession" } | { op: "exportResults" };

type ServerMsg =
  | { t: "welcome"; token: string; playerId: string; state: PlayerView }   // player
  | { t: "welcome"; state: HostView | DisplayView }                        // host/display
  | { t: "state"; state: PlayerView | HostView | DisplayView }             // 完整同步
  | { t: "spin"; spinId: string; stopperNickname: string; youAreStopper: boolean; deadlineAt: number }
  | { t: "draw"; seq: number; number: number; by: "player" | "system" }
  | { t: "claimResult"; reqId: string; ok: boolean; reason?: string; rank?: number; code?: string; retryAfterMs?: number }
  | { t: "roundClosed"; winners: PublicWinner[] }
  | { t: "error"; code: string; message: string }
  | { t: "pong" };
```

- `draw.seq` 逐號遞增。客戶端發現缺號就送 `resync`，伺服器回完整 `state`。
- `youAreStopper` 只對被選中的玩家為 `true`；`spin` 需針對每個連線各自序列化，或另送私訊，避免洩漏。
- 所有會改變狀態的客戶端訊息帶 `reqId`，伺服器對同一 `reqId` 冪等處理。
- HTTP 端點（同一埠）：`GET /healthz`（存活、運行時間）、`GET /status`（只含場次階段與在線人數，供首頁使用，回應 CORS 僅允許 `ALLOWED_ORIGINS`）。

### 7.6 持久化與復原（apps/game-server）

- 引擎狀態為權威，保存在記憶體；每次狀態變更在同一交易中寫入 SQLite（回合開始發 1,000 張卡也只用一次交易）。
- 資料表 [建議]：`players(id, token_hash, nickname, table_no, created_at, last_seen_at)`、`rounds(...)`、`cards(round_id, player_id, grid_json)`、`draws(round_id, seq, number, by, stopper_player_id, at)`、`claims(id, round_id, player_id, ok, reason, rank, code, at)`、`snapshot(id, json, at)`。`token` 只存雜湊。
- 啟動時載入最新 snapshot 還原；客戶端以 token 重連後收到 `state` 即回到正確畫面。
- 重啟風暴：1,000 個客戶端同時重連時伺服器不得崩潰；連線建立流程須輕量（避免每個連線做重 I/O）。

### 7.7 安全與防濫用

- 連線檢查 `Origin` 必須在 `ALLOWED_ORIGINS` 內，否則拒絕升級。
- `ADMIN_TOKEN` 使用 `crypto.timingSafeEqual` 比對；錯誤次數過多暫時封鎖該連線。
- 暱稱：去除控制字元與前後空白、限制長度；顯示時一律當純文字（Angular 預設跳脫，不得使用 `innerHTML`）。
- 限速以**連線或 token** 為單位（例如每連線每秒 5 則）。**不要以 IP 為單位**：活動現場數百支手機可能共用同一個對外 IP，以 IP 限速或 Cloudflare 的 IP 速率規則會誤傷正常玩家。
- `MAX_PLAYERS`（預設 1,500）：超過時拒絕新註冊並回明確訊息。
- 日誌不記錄 token 與完整訊息內容。
- 後端容器以非 root 執行；只開放必要的連出（Cloudflare 通道）。

### 7.8 容量與延遲目標 [建議]

- 1,000 條 WebSocket 連線下，一次 `draw` 廣播到全部客戶端：p95 < 1 秒（於實際家用機器壓測）。
- 序列化廣播內容一次後重複送出；對 `bufferedAmount` 過高的連線跳過本次，由 `resync` 補救。
- 伺服器重啟後 30 秒內 ≥ 99% 的客戶端回復連線並同步。

---

## 8. 家用後端部署（Cloudflare Tunnel）

### 8.1 環境變數（`deploy/.env.example`）

```text
PORT=8787
ALLOWED_ORIGINS=https://<firebase-hosting-domain>,http://localhost:4200
ADMIN_TOKEN=<至少 32 字元隨機字串>
DB_PATH=/app/data/game.sqlite
STOP_TIMEOUT_MS=15000
HEARTBEAT_MS=25000
MAX_PLAYERS=1500
TUNNEL_TOKEN=<Cloudflare 提供的通道 token>
```

### 8.2 docker-compose（`deploy/docker-compose.yml`）

```yaml
services:
  game-server:
    build:
      context: ..
      dockerfile: apps/game-server/Dockerfile
    environment:
      PORT: ${PORT}
      ALLOWED_ORIGINS: ${ALLOWED_ORIGINS}
      ADMIN_TOKEN: ${ADMIN_TOKEN}
      DB_PATH: ${DB_PATH}
      STOP_TIMEOUT_MS: ${STOP_TIMEOUT_MS}
      HEARTBEAT_MS: ${HEARTBEAT_MS}
      MAX_PLAYERS: ${MAX_PLAYERS}
    volumes:
      - ./data:/app/data
    restart: unless-stopped
  cloudflared:
    image: cloudflare/cloudflared:latest
    command: tunnel --no-autoupdate run
    environment:
      TUNNEL_TOKEN: ${TUNNEL_TOKEN}
    depends_on:
      - game-server
    restart: unless-stopped
```

- 家用電腦作業系統 [待確認]。若不使用 Docker，提供等效的 systemd／服務註冊說明（`runbook.md`）。
- 必須使用**具名通道**（遠端管理，token 方式）。不得使用 `trycloudflare.com` 臨時通道（無可用性保證、同時請求與 SSE 有限制）。
- 通道的 Public Hostname 指向 `http://game-server:8787`（compose 內）；WebSocket 走同一主機名稱。

### 8.3 家用機器要求（寫入 runbook）

- 有線網路；關閉睡眠與休眠；關閉自動更新重開機（活動日前後）；接 UPS（如有）。
- 服務隨開機自動啟動、崩潰自動重啟；每日備份 `data/`。
- 不與日常個人用途混用：獨立使用者或虛擬環境，不存放個資與公司資料。
- 備援：遊戲狀態已定期寫入 SQLite。**不要**同時在兩台機器上跑同一個遊戲後端（有狀態，會造成狀態分裂）；備援做法是在第二台機器預先裝好環境，主機故障時手動切換（停舊通道、啟新），並事先演練。

### 8.4 可選強化

- 以 Cloudflare Access 保護 `/host` 相關的管理流量（後端驗證 `Cf-Access-Jwt-Assertion`）。第一版以 `ADMIN_TOKEN` 為主，Access 為加分項 [建議]。

---

## 9. 測試與驗收

### 9.1 自動化測試

| 範圍 | 工具 | 內容 |
| --- | --- | --- |
| game-engine | Vitest | §7.4 所列全部情境 |
| game-server | Vitest + `ws` | 多客戶端整合：加入、發卡、轉盤、按停、提交排名、斷線重連、重啟還原、非法 Origin、非法訊息 |
| Firestore rules | Firebase Emulator | 未登入、一般登入者、授權管理者的讀寫 |
| 前端 | Angular 預設測試 | CSV 驗證與編碼偵測、搜尋過濾、錯誤情境顯示 |
| E2E | Playwright（手機 viewport） | 首頁入口、名單刷新與失敗情境、相框流程（以假檔案）、賓果加入到得獎 |
| 壓測 | `scripts/loadtest.ts` | 1,000 模擬玩家：廣播延遲 p50/p95/p99、claim 處理、重啟風暴 |

### 9.2 驗收項目（對應企劃書第九節）

1. QR Code 與短網址可開啟；手機上可完整閱讀節目表、菜單、中獎名單。
2. 指定帳號可登入、上傳 CSV、預覽並確認發布；錯誤欄位可辨識；員工編號前導零保留；可撤回與匯出；未授權者無法寫入。
3. 名單更新失敗、從未取得、舊資料三種情境提示正確，並顯示時間與版本。
4. 相機授權、選既有照片、相框合成、儲存可用；失敗有替代指引。
5. 賓果完整流程可跑通：加入 → 發卡 → 轉盤按停 → 提交驗證 → 名額滿結束 → 下一回合；斷線重連後卡片與已開號碼一致。
6. 拔掉家用網路線或重啟後端：其他頁面不受影響；賓果顯示暫停並在恢復後自動回復。
7. 壓測達 §7.8 目標。
8. 結束作業：名單匯出、遊戲結果匯出、線上資料刪除與通道關閉的步驟可執行（`docs/teardown.md`）。

### 9.3 實機矩陣 [待確認]

iOS Safari、Android Chrome，以及現場常用的內建瀏覽器（例如 LINE 內建瀏覽器，請主辦方確認實際來源）。相機、儲存、WebSocket 連線、Service Worker 在各環境逐項記錄結果。

---

## 10. 實作階段

| 階段 | 內容 | 完成條件 |
| --- | --- | --- |
| P0 骨架 | npm workspaces、Angular+Ionic 殼層、路由、`environment`、noindex、假內容、Firebase Hosting 設定 | 可建置；手機 viewport 首頁正常 |
| P1 資訊頁 | 節目表、菜單、Service Worker、效能預算 | 內容頁離線可重開（已載入後）；預算通過 |
| P2 中獎名單 | rules、`/staff`、`/winners`、CSV 編碼與驗證、發布／撤回／匯出、稽核 | Emulator 與前端測試通過 |
| P3 拍照 | 相機／選圖、合成、儲存、placeholder 相框、分享開關 | 實機矩陣初測 |
| P4 引擎 | `packages/game-engine` 與 `packages/shared` | §7.4 測試全過 |
| P5 後端 | `apps/game-server`：WS、SQLite、還原、`/status`、安全項目 | 整合測試全過 |
| P6 賓果前端 | `/bingo`、`/host`、`/display` | 本機多瀏覽器可完整跑一場 |
| P7 部署與壓測 | docker-compose、runbook、通道實測、`loadtest.ts`、拔線演練 | 達 §7.8；runbook 可照做 |
| P8 驗收 | E2E、實機矩陣、`teardown.md`、README Open Items | §9.2 全數通過或列明例外 |

建議時程（呼應企劃書）：2026-12 內完成 P0–P2；2027-01 上旬完成 P3–P7 並做現場網路演練；2027-01-12 部署凍結；2027-01-15 活動；2027-01-22 收尾。

---

## 11. 外部設定與待確認事項

### 11.1 需使用者手動完成（Claude Code 無法代做）

1. Firebase：建立專案（Spark 方案）、啟用 Hosting、Firestore、Authentication 的 Google 登入；取得 `firebaseConfig`。
2. 管理者 UID：請指定工作人員先登入 `/staff` 一次，畫面會顯示其 UID，再填入 `firestore.rules` 並部署。
3. Cloudflare：建立具名通道、設定 Public Hostname（對應遊戲網域）、取得 `TUNNEL_TOKEN`；確認網域已託管於 Cloudflare。
4. 家用電腦：安裝 Docker（或依 runbook 安裝替代方案）、完成 §8.3 設定。
5. 素材：提供完整 SVG／AI 原檔（現有 `carnival_material.txt` 內容中途截斷）與羊吉祥物獨立圖層。

### 11.2 待確認清單

- 活動正式名稱、節目與上菜內容、提供資料的截止日。
- 素材與字型授權是否涵蓋網頁與照片使用。
- 賓果參數：格數與號碼範圍、每回合名額與獎項、`linesRequired`、是否每人一場只能得獎一次、桌號是否必填。
- 賓果得獎者是否需併入「中獎名單」頁（目前不併入；結果可匯出 CSV 供人工核對）。
- 後台管理帳號、CSV 欄位定案、操作人員；主持人與賓果操作人員。
- 公司對公開姓名與完整員工編號、照片內部使用及保存期限的規定；公司是否允許使用個人 Google 帳號與外部服務。
- 照片收件工具（免登入、免費、容量與權限）。
- 家用電腦作業系統與網路規格；遊戲網域名稱。
- 實機測試要涵蓋的內建瀏覽器。
- 活動後各項資料的刪除範圍與負責人。

---

## 12. 活動後收尾（`docs/teardown.md` 須涵蓋）

1. 匯出完整中獎名單與賓果結果，確認檔案完整。
2. （如有）確認自願分享的照片已由指定人員下載。
3. 活動後第 7 天（2027-01-22）：關閉 Firebase Hosting、刪除 Firestore 的 `winners_*` 與 `audit`（保留範圍由主辦方確認）。
4. 停止 cloudflared 與 game-server，刪除通道與 Public Hostname，刪除或封存 SQLite 檔。
5. 記錄執行者與時間。
