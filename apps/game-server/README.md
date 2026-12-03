# @yearend/game-server

家用電腦上執行的賓果後端：WebSocket 傳輸、SQLite 持久化。遊戲規則全部在 [`@yearend/game-engine`](../../packages/game-engine)（純邏輯），協定型別在 [`@yearend/shared`](../../packages/shared)。部署與活動當天操作見 [`deploy/runbook.md`](../../deploy/runbook.md)。

## 快速開始（本機）

```bash
# repo 根目錄
npm install
cp apps/game-server/.env.example apps/game-server/.env   # 本機用，已在 .gitignore
npm run dev:server        # tsx watch，修改即重啟
```

- WebSocket：`ws://localhost:8787/ws`（Origin 必須在 `ALLOWED_ORIGINS`，本機預設 `http://localhost:4200`）
- `GET /healthz`：存活、運行秒數、連線數
- `GET /status`：`{ phase, online, roundTitle? }`，供首頁顯示賓果狀態；CORS 只回應白名單來源

## 指令

| 指令 | 說明 |
| --- | --- |
| `npm run dev -w @yearend/game-server` | 開發模式（自動載入工作目錄的 `.env`） |
| `npm run test -w @yearend/game-server` | 整合測試（真的開伺服器在隨機埠、SQLite 用暫存檔） |
| `npm run typecheck -w @yearend/game-server` | 型別檢查（含 `scripts/loadtest.ts`） |
| `npm run build -w @yearend/game-server` | esbuild 打包成 `dist/server.mjs`（`better-sqlite3` 保留為 external） |
| `npm run start -w @yearend/game-server` | 執行打包結果 |
| `npx tsx scripts/loadtest.ts --help` | 壓測，參數見檔頭註解 |
| `node tools/db.mjs backup\|list\|reset\|restore <檔名>` | 資料庫備份、列出、清空、還原（在 `apps/game-server` 執行；Docker 用法見 runbook §5、§6） |

## 環境變數

| 變數 | 預設 | 說明 |
| --- | --- | --- |
| `PORT` | `8787` | 監聽埠 |
| `HOST` | 全部介面 | 監聽位址 |
| `ALLOWED_ORIGINS` | （必填） | 逗號分隔；同時用於 WS 升級檢查與 `/status` CORS |
| `ADMIN_TOKEN` | （必填） | 主持人密碼，少於 32 字元拒絕啟動 |
| `DB_PATH` | `./data/game.sqlite` | SQLite 檔案（資料夾會自動建立）。Docker 映像內為 `/app/data/game.sqlite`（named volume） |
| `BACKUP_DIR` | 資料庫資料夾旁的 `backups/` | `tools/db.mjs` 的備份輸出位置。Docker 映像內為 `/app/backups`（掛到主機 `deploy/backups/`） |
| `STOP_TIMEOUT_MS` | `15000` | 按停者逾時 |
| `HEARTBEAT_MS` | `25000` | 客戶端心跳週期；2 倍時間沒有任何訊息的連線會被關閉 |
| `MAX_PLAYERS` | `1500` | 註冊上限 |
| `REEL_ITEM_MS` / `REEL_WOBBLE` / `REEL_PERIOD_MS` | `110` / `0.45` / `2300` | 轉盤速度與擺盪（難度） |
| `STOP_LAG_TOLERANCE_MS` | `1200` | 按停延遲容忍窗上限 |
| `LOG_LEVEL` | `info` | `debug`／`info`／`warn`／`error`（JSON Lines 輸出） |

## 行為重點

**連線與身分**

- 第一則訊息必須是 `hello`；10 秒內沒送就斷線。版本不符回 `BAD_VERSION`。
- 玩家：token 有效 → 沿用身分；token 無效且沒給暱稱 → `NEED_REGISTER`；有暱稱 → 註冊並發新 token。同一玩家可多分頁連線，最後一條關閉才算離線。
- 主持人：`ADMIN_TOKEN` 先各自 SHA-256 再以 `timingSafeEqual` 比對；同一連線錯 5 次 → `LOCKED` 並斷線。主持人指令失敗回 `hostResult { ok:false, error }`。
- 大螢幕：唯讀，送任何指令都回 `FORBIDDEN`。

**防濫用**

- 每條連線一個 token bucket（每秒 5 則、可累積 10 則；主持人 4 倍）。超過回 `RATE_LIMITED`（每秒最多提示一次）；10 秒內被丟棄超過 50 則才斷線。**不以 IP 計算**（現場大量手機共用對外 IP）。
- 單則訊息 > 4 KB 回 `TOO_LARGE`；> 16 KB 由 ws 直接斷線。
- 改變狀態的請求（`claim`、`stop`、`host`）以「身分 + reqId」冪等，重送得到同一份回覆（LRU 5,000 筆）。
- 日誌不記錄 token 與訊息內容。

**轉盤按停**

- 伺服器每 10 秒用 WebSocket 協定層 ping 量每條連線的 RTT（EWMA）。按停時容忍窗 = clamp(RTT×1.5+250+min(`lagMs`, 500), 400, `STOP_LAG_TOLERANCE_MS`) 毫秒（`stopToleranceMs`），交給 `engine.stop()`。`lagMs` 是手機回報的「看到的畫面落後送出多少毫秒」，讓卡頓的手機也能停在看到的號碼。
- 回報的位置被夾回容忍窗時記一筆 `stop index clamped` 警告（含 `rttMs`、`lagMs`）。
- `draw` 廣播帶 `index`（僅玩家按停時），前端用來把轉盤停在同一格。
- 每 250 ms 呼叫 `engine.checkTimeout()`：按停者逾時或斷線寬限到期時由系統抽號。

**廣播**

- `spin` 只序列化兩個版本（按停者／其他人）；`draw`、`winner`、`roundClosed` 序列化一次送全部。
- 回合建立／開始／結束、暫停／繼續、結束場次時，每個連線收到完整 `state`。
- 主持人頁在任何變化後 250 ms 內收到 `state`（節流）；大螢幕只在在線人數改變時每 3 秒最多更新一次（其他資訊由增量訊息取得）。
- 待送資料 > 1 MB 的連線跳過本次廣播，客戶端發現 `seq` 缺號時送 `resync`。

**持久化（SQLite，WAL，`synchronous=FULL`）**

| 資料表 | 內容 |
| --- | --- |
| `snapshot` | 引擎完整狀態（單列覆寫）。玩家只存 token 雜湊。啟動時以此還原。 |
| `draws` | 每次開號（回合、序號、號碼、按停者、轉盤 ID、停下格子、是否被夾值），只增不改 |
| `claims` | 每次提交（含失敗原因），只增不改；快照內的提交紀錄只保留最近 500 筆，這裡保留完整歷史 |

- **立即寫入**（同一交易含快照與稽核列）：開號、得獎、回合建立/開始/結束、暫停/繼續、結束場次、轉盤開始。
- **合併寫入**（200 ms 內合併成一次交易）：註冊、無效提交、按停者斷線。程序在這 200 ms 內崩潰，這段期間的註冊會遺失（玩家重新整理後會被要求重新輸入暱稱）。
- 正常關閉（SIGINT/SIGTERM）會先寫入再以 1012（service restart）關閉所有連線。
- 快照損毀時拒絕啟動，不會默默從空狀態開始。
- **Docker 部署時資料庫放 named volume**，不放主機資料夾：Windows／macOS 的 Docker Desktop 經由檔案共用寫主機資料夾，`synchronous=FULL` 的每次寫入都很慢。2026-12-03 在 Windows 10 實測 1,000 人，draw 廣播 p95：主機資料夾 510–900 ms，named volume 115–260 ms。

## 檔案

```text
src/
  main.ts     進入點：讀設定、啟動、訊號處理
  config.ts   環境變數解析與驗證
  server.ts   HTTP + WebSocket、連線管理、廣播、持久化排程
  store.ts    SQLite（better-sqlite3）
  util.ts     SHA-256、常數時間比對、token bucket、LRU
  log.ts      JSON Lines 日誌
test/
  client.ts       測試用 WebSocket 客戶端與開機工具
  server.test.ts  整合測試
tools/
  db.mjs      資料庫維運：backup（線上備份，可在執行中）、list、reset、restore（需先停伺服器）
Dockerfile, Dockerfile.dockerignore   容器映像（context 為 repo 根目錄）
build.mjs                             esbuild 打包
```
