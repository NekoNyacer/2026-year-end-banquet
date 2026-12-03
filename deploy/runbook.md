# 賓果後端 Runbook（家用電腦 + Cloudflare 具名通道）

> 對象：負責架設與活動當天顧機的人。照順序做即可；每個步驟後面都有「怎麼確認成功」。
> 只有賓果依賴這台機器。節目表、菜單、中獎名單、拍照在 Firebase，這台機器掛掉不影響它們。

## 0. 架構一覽

```text
手機 ──WSS──▶ Cloudflare 邊緣 ══ 具名通道 ══▶ cloudflared 容器 ──HTTP──▶ game-server 容器（:8787）
                                                                         ├─ Docker 磁碟區 yearend_game-data（SQLite）
                                                                         └─ deploy/backups/（備份輸出）
```

- game-server **不對主機開放任何埠**，只有同一個 compose 網路裡的 cloudflared 連得到。
- 狀態存在 Docker 磁碟區 `yearend_game-data`（SQLite）。伺服器重啟、更新映像都會自動從這裡還原，玩家手機會自動重連。
- 資料庫不放主機資料夾：Windows／macOS 的 Docker Desktop 寫主機資料夾很慢（實測 1,000 人 draw 廣播 p95 0.9 秒，改用磁碟區 0.12 秒）。
- ⚠️ **不要執行 `docker compose down -v`**：`-v` 會刪除磁碟區，也就是刪除所有遊戲資料。

---

## 1. 家用機器要求（規格 §8.3）

| 項目 | 做法 |
| --- | --- |
| 有線網路 | 不要用 Wi-Fi。 |
| 不睡眠、不休眠 | Windows：`powercfg /change standby-timeout-ac 0`、`powercfg /change hibernate-timeout-ac 0`、`powercfg /change monitor-timeout-ac 0`（螢幕可關，主機不能睡）。Linux：`sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target`。 |
| 不自動更新重開機 | Windows：設定 → Windows Update → 暫停更新（涵蓋 2027-01-10 至 01-22）；「使用時間」設為全天。Linux：停用 unattended-upgrades 的自動重開機。 |
| UPS | 有的話接上。 |
| 開機自動啟動、崩潰自動重啟 | 見 §4。 |
| 每日備份 | 見 §5。 |
| 不與個人用途混用 | 建立獨立的使用者帳號（或 VM／WSL 發行版）專門跑這個服務；不要在上面存放個資與公司資料。 |
| 時鐘 | 開啟自動校時（NTP）。 |

---

## 2. Cloudflare 具名通道設定（只能由帳號擁有者操作）

> 必須使用**具名通道**（token 方式、遠端管理）。不要用 `trycloudflare.com` 臨時通道（無可用性保證、有連線限制）。

1. 確認遊戲要用的網域已託管在 Cloudflare（DNS 由 Cloudflare 管理）。
2. 進入 Cloudflare Zero Trust 控制台 → **Networks → Tunnels → Create a tunnel** → 類型選 **Cloudflared** → 命名（例如 `yearend-game`）。
3. 在「Install and run a connector」頁面複製 **token**（`eyJ...` 開頭的長字串）→ 貼到 `deploy/.env` 的 `TUNNEL_TOKEN=`。**不要**在那台電腦上另外安裝 cloudflared 服務（compose 已包含）。
4. **Public Hostname** 分頁 → Add：
   - Subdomain／Domain：例如 `game.<你的網域>`
   - Service：Type `HTTP`、URL `game-server:8787`
   - WebSocket 不需另外設定（Cloudflare 預設支援）。
5. 前端 `environment` 的 `gameWsUrl` 設為 `wss://game.<你的網域>/ws`、`gameHttpUrl` 設為 `https://game.<你的網域>`。
6. 確認：完成 §3 啟動後，在瀏覽器打開 `https://game.<你的網域>/healthz`，應看到 `{"ok":true,...}`。

**不要**在 Cloudflare 設定以 IP 為單位的速率限制規則：現場數百支手機可能共用同一個對外 IP，會誤擋正常玩家。限速已在伺服器以「每條連線」為單位處理。

---

## 3. 首次部署（Docker）

前置：安裝 Docker（Windows／macOS：Docker Desktop；Linux：Docker Engine + compose plugin）與 Git。

```bash
git clone <repo> yearend-party && cd yearend-party/deploy
cp .env.example .env          # Windows PowerShell：Copy-Item .env.example .env
```

編輯 `deploy/.env`：

| 變數 | 填什麼 |
| --- | --- |
| `ALLOWED_ORIGINS` | Firebase Hosting 的網址，例如 `https://<project>.web.app`（有自訂網域就一併列出，逗號分隔）。漏填會導致手機連線被拒（HTTP 403）。 |
| `ADMIN_TOKEN` | 至少 32 字元隨機字串。Linux／macOS：`openssl rand -hex 24`；PowerShell：`-join ((1..48) \| % { '{0:x}' -f (Get-Random -Max 16) })`。交給主持人，**不要**放進聊天群組。 |
| `TUNNEL_TOKEN` | §2 第 3 步取得。 |
| 其他 | 保留預設即可。 |

Linux 需先建立備份資料夾並交給容器內的 `node` 使用者（uid 1000）；Windows／macOS 不需要：

```bash
mkdir -p backups && sudo chown 1000:1000 backups
```

啟動與確認：

```bash
docker compose up -d --build
docker compose ps                    # game-server 應為 healthy，cloudflared 為 running
docker compose logs -f game-server   # 應看到 "listening" 與 "fresh state"（或 "state restored"）
```

外部確認：`https://game.<你的網域>/healthz` 回 200；用手機開前端 `/bingo` 能加入。

### 更新程式

```bash
git pull
docker compose up -d --build game-server   # 狀態會從磁碟區自動還原（日誌 "state restored"）
```

> **部署凍結**：2027-01-12 之後不再更新程式。

---

## 4. 開機自動啟動與崩潰重啟

### Linux（建議）

- `sudo systemctl enable --now docker`。compose 已設 `restart: unless-stopped`，Docker 開機後會自動把兩個容器拉起來；程序崩潰也會自動重啟。
- 確認：重開機後不登入，從另一台裝置打開 `/healthz`。

### Windows + Docker Desktop

- Docker Desktop → Settings → General → 勾選 **Start Docker Desktop when you sign in**。
- Docker Desktop 需要**使用者登入**才會啟動：設定該帳號自動登入（`netplwiz`），並把螢幕鎖定交給螢幕保護程式（鎖定不影響容器）。
- 確認：重開機後等 2 分鐘，從手機打開 `/healthz`。

### 不使用 Docker 的替代方案

先在機器上安裝 Node.js 26（LTS）與 Git，然後：

```bash
npm ci --workspace @yearend/game-server --include-workspace-root=false --ignore-scripts
npm run build -w @yearend/game-server      # 產生 apps/game-server/dist/server.mjs
```

把 `deploy/.env` 的內容放到 `apps/game-server/.env`（`DB_PATH` 改成本機路徑，例如 `./data/game.sqlite`；`ALLOWED_ORIGINS`、`ADMIN_TOKEN` 同上）。伺服器啟動時會自動讀取工作目錄下的 `.env`。

**Linux：systemd**

`/etc/systemd/system/yearend-game.service`：

```ini
[Unit]
Description=Yearend bingo game-server
After=network-online.target
Wants=network-online.target

[Service]
User=yearend
WorkingDirectory=/opt/yearend-party/apps/game-server
ExecStart=/usr/bin/node --enable-source-maps dist/server.mjs
Restart=always
RestartSec=2
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now yearend-game
sudo cloudflared service install <TUNNEL_TOKEN>   # cloudflared 以系統服務執行
```

此時 Public Hostname 的 Service URL 要改成 `http://localhost:8787`。

**Windows：NSSM（免費、開源）**

```powershell
nssm install yearend-game "C:\Program Files\nodejs\node.exe" "--enable-source-maps dist\server.mjs"
nssm set yearend-game AppDirectory C:\yearend-party\apps\game-server
nssm set yearend-game AppExit Default Restart
nssm set yearend-game Start SERVICE_AUTO_START
nssm start yearend-game
cloudflared.exe service install <TUNNEL_TOKEN>
```

同樣把 Public Hostname 的 Service URL 改成 `http://localhost:8787`。服務模式不需要使用者登入。

---

## 5. 備份

用映像內附的工具 `tools/db.mjs`（SQLite 線上備份，伺服器執行中也能取得一致的副本，不必停機）。以下都在 `deploy/` 目錄執行：

```bash
docker compose exec -T game-server node tools/db.mjs backup
# ✓ 備份完成：/app/backups/backup-2027-01-15_19-30-05.sqlite（0.82 MB，快照時間 …）
```

- 備份檔出現在主機的 `deploy/backups/backup-YYYY-MM-DD_HH-MM-SS.sqlite`（台北時間），是單一檔案，可直接複製到另一台機器或雲端硬碟。每次備份都是新檔，不會覆蓋舊的。
- 伺服器已停止時改用 `docker compose run --rm --no-deps game-server node tools/db.mjs backup`。
- 查看備份：`docker compose run --rm --no-deps game-server node tools/db.mjs list`。
- 每日排程：Linux 用 cron；Windows 用「工作排程器」執行第一行（工作目錄設為 `deploy`）。
- 活動當天：開場前、每個回合結束後各做一次。

---

## 6. 重設、還原與備援切換

清空與還原都必須先停伺服器（工具會檢查，伺服器還在跑就拒絕執行）。執行前目前的資料庫會先搬到 `deploy/backups/` 底下的子資料夾，不會直接刪除。

**彩排後清空，準備正式場次**

```bash
docker compose stop game-server
docker compose run --rm --no-deps game-server node tools/db.mjs reset
docker compose start game-server      # 日誌顯示 "fresh state"
```

舊的玩家 token 會失效，手機會要求重新輸入暱稱。

**從備份還原**

```bash
docker compose stop game-server
docker compose run --rm --no-deps game-server node tools/db.mjs list                       # 找檔名
docker compose run --rm --no-deps game-server node tools/db.mjs restore backup-2027-01-15_19-30-05.sqlite
docker compose start game-server      # 日誌顯示 "state restored" 與備份的快照時間
```

**備援切換到第二台機器**（事先在第二台完成 §3，但**不要**啟動）

1. 主機還能操作：`docker compose stop game-server` → `docker compose run --rm --no-deps game-server node tools/db.mjs backup`（停機後備份，不會漏掉最後的變更）→ `docker compose down`（**不要**加 `-v`）。主機已死機就直接拔網路線，確保它不會再連上 Cloudflare。
2. 把最新的備份檔複製到備援機的 `deploy/backups/`（主機拿不到就用最近一次複製出來的備份，會遺失之後的變更）。
3. 備援機：`docker compose run --rm --no-deps game-server node tools/db.mjs restore <檔名>` → `docker compose up -d`，使用**同一個** `TUNNEL_TOKEN`，網址不變，手機會自動重連。

> ⚠️ **絕對不要讓兩台同時執行**。同一個通道有兩個連接器時，Cloudflare 會把連線分到兩台，造成兩份不同的遊戲狀態。

---

## 7. 演練（活動前至少一次，規格 §9.2 第 6 項）

1. **拔線演練**：遊戲進行中拔掉家用電腦網路線 → 手機賓果頁顯示「遊戲暫停」，其他頁面正常 → 插回 → 30 秒內自動恢復，卡片與已開號碼一致。記錄恢復時間。
2. **重啟演練**：`docker compose restart game-server` → 同上，確認回合、卡片、已開號碼、得獎者都在。
3. **壓測**：從另一台電腦對正式網址跑（**彩排資料庫**，不要對正式場次跑，壓測會建立並結束回合）：

   ```bash
   npx tsx scripts/loadtest.ts --url wss://game.<你的網域>/ws --origin https://<project>.web.app --admin <ADMIN_TOKEN> --players 1000
   npx tsx scripts/loadtest.ts ... --storm server   # 出現提示後在家用電腦執行 docker compose restart game-server
   ```

   目標：draw 廣播 p95 < 1 秒；重啟後 30 秒內 ≥ 99% 重連。壓測完依 §6 清空資料庫。

   本機參考數據（不含網際網路延遲）：

   | 環境（2026-12-03，同一台 Windows 10、8 核） | draw 廣播 p95 | 重啟後 30 秒內重連 |
   | --- | --- | --- |
   | 直接用 Node 執行 | 55 ms | 1,000/1,000（p95 4.6 秒） |
   | Docker Desktop，資料庫在磁碟區（目前設定），壓測程式在同一個 compose 網路 | 115–260 ms | 1,000/1,000（p95 6.1 秒，`docker compose restart`） |
   | Docker Desktop，資料庫在主機資料夾（舊設定，已棄用） | 510–900 ms | — |

   壓測程式本身也在同一台電腦上跑，數字偏保守。實際經 Cloudflare 通道的數字以現場演練為準。

---

## 8. 活動當天檢查清單

**前一天（T-1）**

- [ ] `git pull` 到凍結版本；`docker compose up -d --build`。
- [ ] 依 §6 清空彩排資料庫。
- [ ] 電源、睡眠、更新設定再檢查一次（§1）。
- [ ] 從手機 4G（非公司 Wi-Fi）開 `/healthz` 與前端 `/bingo`。
- [ ] 主持人拿到 ADMIN_TOKEN，並在 `/host` 實際登入一次。

**開場前 2 小時**

- [ ] `docker compose ps` 兩個容器都正常；`/healthz` 回 200。
- [ ] 大螢幕開 `/display`，QR Code 可掃。
- [ ] 做一次備份（§5）。
- [ ] 準備好備援機（關機或未啟動狀態）與這份 runbook 的紙本。

**進行中**

- [ ] `docker compose logs -f game-server` 開著。`stats` 每分鐘一行（連線數、在線玩家、記憶體）；`stop index clamped` 警告代表有人回報的轉盤位置超出容許範圍（可能網路很慢，或有人竄改）。
- [ ] 每回合結束後在 `/host` 匯出結果 CSV，並做一次備份。

**結束後**

- [ ] `/host` → 結束場次 → 匯出結果 CSV。
- [ ] 最後一次備份。
- [ ] 收尾步驟見 `docs/teardown.md`。

---

## 9. 疑難排解

| 現象 | 原因與處理 |
| --- | --- |
| 手機一直「連線中」，瀏覽器主控台看到 WebSocket 403 | 前端網址不在 `ALLOWED_ORIGINS`。修改 `deploy/.env` 後 `docker compose up -d game-server`。 |
| 主持人登入顯示「錯誤次數過多」 | 同一連線輸錯 5 次會被斷線；重新整理頁面、確認 token 後再試。 |
| `/healthz` 從外部打不開，本機 `docker compose ps` 正常 | 檢查 `docker compose logs cloudflared`；確認 Public Hostname 指向 `game-server:8787`、`TUNNEL_TOKEN` 正確。 |
| game-server 啟動即退出，日誌寫 ADMIN_TOKEN 少於 32 字元 | 依 §3 重新產生。 |
| game-server 啟動時解析快照失敗 | 資料庫損毀。伺服器刻意不會從空狀態啟動（避免所有玩家失去身分），請依 §6 從備份還原。 |
| `tools/db.mjs` 顯示「伺服器還在執行」 | 先 `docker compose stop game-server` 再執行清空或還原。 |
| 重新部署後所有玩家都要重新輸入暱稱 | 磁碟區被刪了（有人執行過 `docker compose down -v` 或 `docker volume rm`）。依 §6 從備份還原。 |
| 有人說自己是按停者卻沒看到按鈕 | 他的連線可能剛好斷線；15 秒後（斷線則約 3 秒）系統會自動抽號，或主持人按「強制停止」。 |
