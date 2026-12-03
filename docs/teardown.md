# 活動後收尾（規格 §12）

> 活動：2027-01-15｜線上保留至：2027-01-22｜執行前先確認保留範圍與負責人（README Open Items）。
> 每一步完成後在最下方「執行紀錄」填寫執行者與時間。

## 1. 活動結束當晚（2027-01-15）

1. **賓果結果匯出**：主持台 `/host` →「匯出結果 CSV」。確認每一輪的名次、暱稱、桌號、驗證碼都在檔案內。
2. **結束場次**：主持台按「結束場次」，首頁賓果狀態會顯示「已結束」。
3. **備份 SQLite**：依 [deploy/runbook.md](../deploy/runbook.md) §5 做一次備份（檔案在 `deploy/backups/`），與 CSV 一起存到主辦方指定位置。
4. **中獎名單匯出**：`/staff` →「匯出名單」→「匯出完整名單」，確認筆數與現場公告一致。

## 2. 照片分享（如有開啟）

- 確認主辦方收件管道中的照片已由指定工作人員下載。
- 依告知內容，線上保存七天後刪除（2027-01-22）。

## 3. 保留期結束（2027-01-22）

### Firebase

1. 再匯出一次中獎名單（若期間有撤回或補發）。
2. Firestore：刪除 `winners_published`、`winners_draft`、`audit` 集合（保留範圍由主辦方確認；若需保留稽核，先匯出 audit）。
   - Firebase Console → Firestore Database → 選集合 → 刪除集合。
3. Hosting：`firebase hosting:disable`（在 `firebase/` 目錄），或 Console → Hosting → 停用網站。
4. Authentication：刪除工作人員登入產生的使用者紀錄（Console → Authentication → Users）。
5. 確認沒有綁定計費（Spark 方案）。

### 家用後端與 Cloudflare

1. 在 `deploy/` 目錄先做最後一次備份：`docker compose stop game-server` → `docker compose run --rm --no-deps game-server node tools/db.mjs backup`。
2. `docker compose down`（停止並移除 game-server 與 cloudflared 容器；資料磁碟區仍保留）。
3. Cloudflare Zero Trust → Networks → Tunnels：刪除具名通道與其 Public Hostname；DNS 中對應的 CNAME 一併刪除。
4. SQLite（只含暱稱、桌號與遊戲紀錄，不含員工編號），依主辦方決定：
   - 刪除線上資料：`docker volume rm yearend_game-data`。
   - `deploy/backups/` 內的備份檔：**刪除**或**加密封存**。
5. 撤銷 `ADMIN_TOKEN`、`TUNNEL_TOKEN`（刪除 `deploy/.env`）。
6. 家用電腦恢復日常設定（睡眠、自動更新）。

### 其他

- 短網址服務：停用或改指向結束公告頁。
- 若有建立的照片收件表單／資料夾，依告知內容刪除。

## 4. 執行紀錄

| 步驟 | 執行者 | 日期時間 | 備註 |
| --- | --- | --- | --- |
| 賓果結果匯出 |  |  |  |
| SQLite 備份 |  |  |  |
| 中獎名單匯出 |  |  |  |
| Firestore 資料刪除 |  |  |  |
| Hosting 停用 |  |  |  |
| 通道與 DNS 刪除 |  |  |  |
| SQLite 刪除／封存 |  |  |  |
