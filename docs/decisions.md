# 實作決策紀錄

> 規格（[SPEC.md](SPEC.md)）標示 [建議] 或未明訂、由實作者決定的事項，以及與規格的差異。每項附理由，方便主辦方複核。最後更新：2026-12-03。

## 1. 與規格的差異（需要知道）

| # | 主題 | 規格 | 實作 | 理由 |
| --- | --- | --- | --- | --- |
| D1 | 賓果轉盤 | §5.9-7：收到 draw 後停轉 | 轉盤是真的遊戲邏輯：按停者看到的號碼就是開出的號碼（見 §2） | 專案負責人 2026-12-02 指示 |
| D2 | 前端元件庫 | Angular + Ionic | Ionic 只負責骨架與行為；看得到的元件一律用 **DaisyUI 5（Tailwind CSS 4）** | 專案負責人 2026-12-03 指示，方便後續調整 |
| D3 | 首頁路由 | `/` 為首頁 | `/` 是 Figma 的「大門」入口頁，點「進入樂園」到 `/map`（功能首頁：五個入口、目前節目、賓果狀態、短網址、聲明） | 依 Figma 設計稿；QR Code 仍指向 `/` |
| D4 | 底部導覽 | 未規定 | 採 Figma 的 5 格版本：地圖／節目／菜單／名單／互動（＝賓果）；拍照頁全螢幕不顯示導覽列 | Figma 元件頁 |
| D5 | 按停者斷線 | 斷線即自動抽號 | 斷線後最多再等 3 秒（`stopperDisconnectGraceMs`）才由系統抽號；寬限內重連仍可按 | 手機鎖屏、切 App、網路抖動會造成短暫斷線 |
| D6 | 暫停 | 凍結 spin 與 claim | 暫停時若轉盤正在轉，**取消該次轉盤（不開號）**，按停者保留下次被選的資格 | 避免暫停期間逾時而由系統抽號 |
| D7 | 資料表 | players/rounds/cards/draws/claims/snapshot | 只保留 `snapshot`（單列覆寫）與只增不改的 `draws`、`claims` 稽核表 | 引擎狀態本來就是一份可序列化快照；發 1,000 張卡＝一次交易 |
| D8 | cloudflared 映像 | `:latest` | 固定 `2026.11.2` | 避免活動期間重開機拉到未測過的版本 |
| D9 | 主持人指令失敗 | 未規定 | 回 `hostResult { ok:false, error }`（中文訊息），不走通用 `error` | 主持台可直接顯示原因 |
| D10 | SQLite 位置 | `volumes: ./data:/app/data` | Docker named volume `yearend_game-data`；備份由 `tools/db.mjs` 輸出到主機 `deploy/backups/` | Windows Docker Desktop 寫主機資料夾太慢：1,000 人 draw 廣播 p95 510–900 ms（加上埠轉發達 1.4 秒），named volume 為 115–260 ms（2026-12-03 實測） |
| D11 | 換頁轉場與底部導覽 | 未規定 | 導覽列常駐在 `TabsShell`（無路徑外殼路由＋巢狀 `ion-router-outlet`），大門與各分頁頁面（含賓果）都是它的子路由，網址不變。換分頁走 `TabNav`：`navigateRoot({ animated: true })`，方向依導覽列順序，轉場是 Ionic iOS 滑入縮短成 300ms（`prefers-reduced-motion` 時幾乎瞬間）。拍照等外層頁面進出時整個外殼一起滑動 | Ionic 的 `routerDirection="root"` 預設沒有動畫；每頁自帶導覽列時，轉場還會連導覽列一起滑。`ion-tabs` 的分頁切換被寫死不動畫、tab bar 又是 Shadow DOM（與 D2 衝突）。大門必須放在外殼底下：Ionic 以路由網址當頁面快取 key，並列的兩個 `path: ''` 會撞 key，外殼會被誤認成大門頁（2026-12-03 實測） |
| D12 | 相框格式與切換 | §5.7：疊一張透明 PNG 相框 | `frames.json` 可列多個相框，`src` 可為 PNG 或 SVG，使用者左右滑動切換（細節見 §5「相框」） | 設計師用向量軟體編輯，SVG 免轉檔；多個相框讓賓客有選擇。SVG 先畫成輸出尺寸的離屏 canvas，避免拖曳時每一格都重新算圖，輸出尺寸也不受瀏覽器對 SVG 固有尺寸的處理影響（2026-12-03 Chromium 與 WebKit 實測） |

## 2. 可瞄準的轉盤（D1 的設計）

**目標**：按停者看得到正在轉的號碼，按下瞬間就停在看到的號碼，有機會轉到想要的數字，但不能太容易；同時不能讓竄改過的手機任意指定號碼。

**號碼帶**：每次轉盤把「尚未開出的號碼」隨機打亂成一條循環帶。位置以「格」為單位：

```text
pos(t) = [ t + (w·P / 2π) · ( sin(2πt/P + φ) − sin φ ) ] / itemMs
中央號碼 = numbers[ floor(pos) mod n ]
```

- 速度在 `(1 ± wobble) / itemMs` 間平滑擺盪，週期 `periodMs`，起始相位 φ 每次隨機 → 看得到號碼，但無法靠固定節奏抓時機。
- 前後端共用同一個函式（`packages/shared/src/reel.ts`），所以畫面與伺服器算出的位置一致。
- 前端轉速越快號碼越淡（最多淡 25%，看得到但不清楚），中央指針標示「停在這格」。
- 轉盤只改 `transform`、`opacity` 與文字，不用 CSS `filter`、`mask-image`、`text-shadow`：2026-12-03 在 Docker 的 WebKit 實測，`filter: blur()` 讓影格間隔變成 3–4 秒、`text-shadow` 150–200 ms，都不用時 41 ms（Chromium 都約 20 ms）。掉影格會直接影響按停者瞄準。

**按停流程**：

1. 主持人按「開始轉盤」→ 伺服器送 `spin`（號碼帶、參數、已轉毫秒數、剩餘秒數；一律用相對時間，避免手機時鐘誤差）。
2. 按停者 `pointerdown` 時，找出**手指按下當下（`event.timeStamp`）畫面上已畫出的最新影格**，以它的中央格子為 `index`，畫面立即凍結，送出 `stop { spinId, index, lagMs }`。`lagMs` ＝ 那個影格到送出的毫秒數（含事件排隊）。
   - 不能用「事件時間點的理論位置」：它比畫面超前最多一個影格，轉速快時剛好跨到下一格，按停者會看到 B6 卻開出 B9（E2E 實際抓到）。
   - 手機卡頓時事件可能排隊幾百毫秒（WebKit 實測 184–300 ms），所以也不能用「處理事件當下的畫面」。
3. 伺服器以 `clampStopIndex` 驗證：`index` 必須落在 `[index(now − 容忍窗), index(now)]`；超出就夾到窗內最近的一格（並記警告日誌）。開出該格的號碼。
4. 廣播 `draw { number, index }`；其他手機與大螢幕停在同一格（按停者看到的那格）。

**容忍窗**：誠實的手機收到 `spin` 才開始計時，看到的位置一定落後伺服器約一個 RTT，再加上畫面本身的延遲。伺服器用 WebSocket 協定層 ping 量每條連線的 RTT：

```text
容忍窗 = clamp( RTT×1.5 + 250 + min(lagMs, 500), 400, STOP_LAG_TOLERANCE_MS=1200 ) ms     （stopToleranceMs）
```

沒有採計 `lagMs` 之前，卡頓的手機（E2E 的 WebKit）按停會被夾值，轉盤跳到別的號碼。

**難度旋鈕**（環境變數，免改程式）：`REEL_ITEM_MS`（預設 110，越小越快越難）、`REEL_WOBBLE`（預設 0.45）、`REEL_PERIOD_MS`（預設 2300）。建議活動前找幾個人實測後調整。

**已知風險（接受）**：改過程式的手機可以在容忍窗內挑號碼，約 4–11 格（依 RTT 與回報的 `lagMs`，總長不超過 1.2 秒）。要做到這件事得在 15 秒內攔截並改寫 WebSocket 訊息，對內部尾牙而言風險可接受；伺服器會記錄被夾值的按停（日誌含 `rttMs`、`lagMs`）。

**驗證**：E2E（Docker，Android Chrome 與 iPhone WebKit）每場前 5 次轉盤由按停者按停，檢查「手指按下當下畫面上的號碼＝凍結的號碼＝所有手機與大螢幕開出的號碼」。

**其他規則**：

- 沒有可選的按停者時，轉盤轉 6 秒後由系統抽號（`noStopperTimeoutMs`）。
- 系統抽號（逾時、強制停止、無按停者）用 `crypto.randomInt` 從剩餘號碼中抽，不使用轉盤位置（避免可預測）。
- 被選中就算「當過按停者」，逾時也算；全部當過才重置。

## 3. 協定（packages/shared）與規格範例的差異

- `stop` 多了 `index` 與選填 `lagMs`；`draw` 多了選填 `index`、`spinId`、`stopperNickname`。
- `spin` 與 state 中的轉盤資料用 `elapsedMs`、`deadlineInMs`（相對時間），不用 `deadlineAt`。
- `welcome` 帶 `role`；新增 `winner`（單一得獎者廣播）、`hostResult`；`roundClosed` 帶 `roundId`、`reason`。
- `error.code` 為固定列舉（BAD_MESSAGE、RATE_LIMITED、NEED_REGISTER、LOCKED、NOT_STOPPER…，見 `protocol.ts`）。
- 前端收到 `state` 時，若轉盤 `spinId` 相同就保留本機計時基準，避免動畫跳動。

## 4. 遊戲引擎與後端

- 提交檢查順序：未進行／暫停 → 已得獎 → 沒有卡 → 冷卻中 → 名額已滿 → 線數不足。只有「線數不足」會累計無效次數並冷卻 10 秒。
- 4 碼驗證碼回合內不重複；只在主持台與得獎者本人畫面顯示，不出現在公開名單。
- 寫入時機：開號、得獎、轉盤開始、所有主持人指令 → 立即寫（`synchronous=FULL`）；註冊、無效提交、按停者斷線 → 200 ms 內合併寫入。當機最多遺失 200 ms 內的註冊（玩家重新輸入暱稱即可）。快照損毀時拒絕啟動。
- 限速以連線為單位：每秒 5 則、可累積 10 則（主持人 4 倍）；10 秒內被丟棄超過 50 則才斷線；**不以 IP 計算**。已知風險：有人開大量連線可把 `MAX_PLAYERS` 註冊滿。
- 連線存活：任何訊息或 pong；閒置超過 2×HEARTBEAT 關閉；10 秒內未送 hello 斷線。按停資格看「應用層訊息」時間，背景分頁（計時器被節流）自然不會被選中。
- 廣播：主持台 state 節流 250 ms；大螢幕只在結構性變化時收完整 state，在線人數每 3 秒最多一次。
- Docker：`node:26-slim`、`npm ci --ignore-scripts`（better-sqlite3 13 自帶預編譯檔）；game-server 不對主機開埠，只有 cloudflared 連得到。資料庫在 named volume（D10），映像內附 `tools/db.mjs`（backup／list／reset／restore；reset、restore 會先確認伺服器已停止，並把目前的資料庫搬到備份資料夾而不是刪除）。
- 伺服器啟動時自動載入工作目錄的 `.env`（不覆寫已設定的變數）。

## 5. 前端

- **技術**：Angular 22（zoneless、signals、standalone）＋ Ionic 9 standalone。Angular 22 需要 TypeScript 6.0.x，整個 monorepo 固定 `typescript ~6.0.3`。
- **樣式分層**：`@layer ionic, theme, base, components, utilities`。Ionic 只載入 core/structure 並放在最低層；Ionic 的 normalize/typography 不載入（由 Tailwind Preflight 取代）。主題在 `apps/web/src/styles.css` 的 `@plugin 'daisyui/theme'`（名稱 `carnival`），改色、圓角、按鈕高度都改這裡。
- **避免撞名**：DaisyUI 有 `.hero`、`.card`、`.btn`、`.footer`、`.carousel` 等全域 class，自訂 class 不可用這些名字。
- **分頁與換頁（D11）**：分頁頁面不放導覽列，也不放 `ion-footer`（賓果頁的 footer 只放「賓果！」按鈕）。新增分頁＝在 `shared/tab-nav.ts` 的 `TAB_ORDER` 與 `shared/tab-bar.ts` 的 `TABS` 各加一格，路由放進 `app.routes.ts` 裡 `TabsShell` 的 children。換分頁一律走 `TabNav`（導覽列、主舞台入口卡片）；不在導覽列上、但要標示成某分頁的頁面（賓果→主舞台）登記在 `SUBPAGE_TAB`。Docker 的無頭 WebKit 跑 Ionic 轉場會停在動畫第一格，轉場時序用 Chromium 驗證，順暢度要用實機看。
- **字型**：Google Fonts「Noto Sans TC」（免費）；Service Worker 以 lazy 快取。
- **時間**：一律以 UTC+8 計算顯示，不依賴手機時區。節目「進行中」＝從該項時間到下一項開始；最後一項持續 30 分鐘。
- **中獎名單**：進頁時若沒有快取或快取超過 60 秒才自動讀一次，其餘靠「更新名單」或下拉（3 秒冷卻）。Firebase 未設定時讀 `assets/mock/winners.json` 並明確標示「示範資料」。
- **後台**：以「能否讀 audit」判斷是否為授權管理者。發布＝單一交易（寫 draft、更新 current、寫 audit）。批次內的 `publishedAt` 存 ISO 字串（Firestore 不允許在陣列中使用 serverTimestamp），文件層級的 `publishedAt` 用 serverTimestamp。匯出 CSV 員工編號維持純文字（Excel 直接開會去掉前導零，介面上有提示改用「從文字/CSV」匯入）。
- **拍照**：預覽鏡像、輸出不鏡像；相片長邊限制 2400 px、輸出 1080×1440 JPEG 0.9。儲存順序：Web Share（含檔案）→ `<a download>` → 顯示圖片提示長按儲存。
- **相框（D12）**：`frames.json` 可列多個相框，`src` 可為 PNG 或 SVG；載入時一律先畫成輸出尺寸的離屏 canvas（`core/frame-image.ts`），拖曳預覽與輸出都用這張圖，所以 SVG 只解析一次。相機畫面左右滑動預覽、編輯畫面滑「相框列」（一指拖曳是移動相片，不能同時換相框）可循環切換，列上也有 ‹ › 按鈕；只有一個相框時不顯示切換列。限制：所有相框要與第一個相框同輸出尺寸（版面固定 3:4），尺寸不同的會被略過；載不到的相框會自動從清單移除。SVG 若只有 `viewBox`（Illustrator 勾「Responsive」），載入時會補上 `width`／`height`（`withSvgSize`）。Illustrator 匯出建議：畫板 1080×1440 px、文字轉外框、圖片選 Embed、少用濾鏡特效。
- **效能預算**：initial raw 警告 700 kB、錯誤 1 MB；實測首頁 initial 約 659 kB raw／**156 kB 傳輸**，另有大門背景 `gate-bg.png` 約 156 kB（`assets/img` 會被 Service Worker 預載），低於規格 1 MB。Firebase 只在 `/winners`、`/staff` 動態載入；QR Code 只在 `/display` 載入。
- **Service Worker**：預快取 app shell 與 `assets/img`（大螢幕背景 `key-visual.jpg` 除外，避免每支手機都下載 300 KB）；`assets/content` 採 freshness（4 秒逾時用快取）。部署凍結日（2027-01-12）起不再提示新版本。

## 6. 素材

- Figma 免費方案的 MCP 呼叫額度用完（升級需付費，依零預算規則不升級）。插圖由 Figma Assets 框架的 **1x 匯出**裁切去背（`design/extract_assets.py`），在高解析螢幕上略模糊。**請在 Figma 桌面版把對應圖層 Export PNG @3x，以相同檔名覆蓋 `apps/web/src/assets/img/`**（清單見 README）。
- 大門頁（2026-12-03 重新設計，同日再調整兩次）：背景是使用者提供的 Figma 匯出 `gate-bg.png`（1206×2622，@3x，帳篷與大門招牌在上、地面與彩色道路在下，中間是純天空 `#2991d2`），舊的整張大門圖 `gate.png` 已刪除（git 歷史可取回）。版面由上往下三段：①屋頂＝圖的 y 0–392（`<img>` 絕對定位、容器 `overflow:hidden` 裁切，不用 CSS `url()`，避免建置多產生一份重複圖檔），上面飄兩顆熱氣球；②天空＝純色、可伸縮，**大標題 `logo-sign.png` 緊貼在大門招牌下方**，日期（以「 · 」拆兩行）在標題下，摩天輪與旋轉木馬站在地平線上、分列兩側；③地面＝圖的 y 544–874，DaisyUI 登入卡片緊貼在地平線下方（卡片與圖疊在同一個 grid 格，卡片比圖高時整段長高）。390×844 剛好一屏不用捲動，矮螢幕可捲動（`ion-content`，鍵盤跳出、橫放都能捲）。≥520px 時大門是一欄，寬度＝`clamp(320px, 46vh, 480px)`，所以 1280×800 桌面與 768×1024 平板也剛好一屏，兩側深藍；元件大小用 `cqw`（相對這一欄）。`gate-bg.png` 在 `assets/img` 底下會被 Service Worker 預載（約 156 kB）。
- 大螢幕背景取自主辦方提供的 SVG（`design/source/background.svg`）內嵌的主視覺點陣圖。
- 菜單頁的 Figma 畫面未取得，版面比照節目表。
- 相框為 `scripts/make-placeholder-frame.ts` 產生的 PLACEHOLDER，待主辦方提供吉祥物獨立圖層。

## 7. 靜態版（static 分支）

- **D13 全面靜態化（2026-12-03，使用者決定）**：員工登入、賓果、中獎名單都改成靜態 JSON，部署在 GitHub Pages；更新內容＝改 `assets/content` 的 JSON 後重新部署。移除 Firebase（Firestore、Auth、`/staff`）、賓果伺服器（`apps/game-server`、SQLite、WebSocket）、`/host`、`/display`、可瞄準轉盤（`shared/reel.ts`）。`packages/game-engine` 只剩 `generateCard` 被前端使用。
- **員工編號只是索引，不是驗證**：名冊 `roster.json` 是公開檔案（只放編號、桌次、座號，不放姓名）。領獎一律在現場核對識別證。
- **賓果卡由員工編號決定**：`cardFor(empId, cardSalt)` 用固定種子亂數（`core/bingo-static.ts`），不需要伺服器配卡，主持人的核對頁（`/verify`）可用同一函式重算。`cardSalt` 活動開始後不可改。
- **賓果流程**：分階段開號（每階段約 5 個，間隔半小時），每階段改一次 `bingo.json` 並部署。號碼不可預先放進 repo（公開的 git 歷史）。得獎由主持人核對後寫進 `winners.json`，沒有名額、排名、驗證碼機制。
- **每階段會有多少人連線**要先決定（累計 15 個號碼約 6 人、20 個約 22 人、25 個約 64 人、30 個約 144 人，以 1,000 張隨機卡、任一條線模擬；`linesRequired` 可調高）。
- **GitHub Pages 的取捨**：公開 repo、無法自訂標頭（只有 meta noindex）、預設快取 10 分鐘（內容 JSON 一律用 `fetch(..., { cache: 'no-cache' })`）、沒有 rewrite（建置後複製 `index.html` 為 `404.html` 當 SPA fallback）、專案網站在子路徑（`--base-href /<repo>/`；manifest 的 `start_url` 改成相對路徑）。
- **發布前檢查**：`scripts/validate-content.mjs` 在 CI 建置前執行，格式錯誤不部署（得獎員編不在名冊只警告）。
- **Git 作者**：此 repo 的本機 git 設定使用 GitHub noreply 信箱，避免公開 repo 暴露個人信箱。
