# 2027 尾牙互動網頁｜夢想嘉年華（靜態版）

手機掃 QR Code 開啟的活動網頁：節目表、菜單、座位、得獎名單、賓果、吉祥物相框拍照。
Angular + Ionic + DaisyUI，**純靜態、沒有後端**，部署在 GitHub Pages。

> 這是 `static` 分支。有 Firebase 與賓果伺服器（可瞄準轉盤）的完整版保留在 `master`（本機提交，沒有推到 GitHub）。

- 網址：<https://nekonyacer.github.io/2026-year-end-banquet/>
- 決策與取捨：[docs/decisions.md](docs/decisions.md) 的第 7 節

## 運作方式

| 功能 | 做法 |
|---|---|
| 大門 | 輸入員工編號，對照 `roster.json`；編號存在手機的 localStorage，**不是真正的驗證**（沒有密碼） |
| 座位 | `roster.json` 裡編號對應的桌次、座號，用圓桌示意圖標出位置 |
| 賓果卡 | 由員工編號決定（固定種子亂數，同編號永遠同一張），不需要儲存 |
| 賓果號碼 | 工作人員每個階段把新號碼加進 `bingo.json` 並發布；參與者按「更新號碼」或下拉重新整理 |
| 誰得獎 | 網站只顯示連線數；得獎者找主持人，主持人用 `/verify` 輸入員工編號核對，再把得獎者加進 `winners.json` |
| 得獎名單 | `winners.json`，更新方式同上 |
| 節目表 | `schedule.json`；手機依自己的時間（固定以台灣時間 +08:00 計算）標示「進行中」 |

## 活動當天怎麼更新內容

資料都在 [apps/web/src/assets/content/](apps/web/src/assets/content/)。**改檔 → commit → push 到 `static` 分支**，
GitHub Actions 會先檢查內容（`scripts/validate-content.mjs`），通過才建置、發布，約 1～3 分鐘後上線。
可以直接在 GitHub 網頁上編輯檔案後 commit，不需要安裝任何東西。

| 檔案 | 什麼時候改 | 重點 |
|---|---|---|
| `bingo.json` | 每個階段開號後 | 在對應階段的 `numbers` 填 5 個號碼（1～75，不可重複）；`linesRequired` 是要連幾條線；更新 `updatedAt` |
| `winners.json` | 每輪抽獎後 | 在 `batches` 加一批，`empId` 是字串（保留前導零）；`demo` 拿掉或改 `false` |
| `roster.json` | 活動前一次 | `{ "id": "員編", "table": 桌次, "seat": 座號 }`，**不要放姓名** |
| `schedule.json`、`menu.json` | 活動前 | 時間格式 `HH:mm` |

- **號碼要在該階段開始時才寫進去再 push**，不要預先放進 repo（repo 是公開的，歷史紀錄看得到後面的號碼）。
- 發布前可在本機跑 `npm run validate`；push 後在 GitHub 的 Actions 分頁看進度，失敗會顯示是哪個檔案哪一行有問題，**失敗不會上線**。
- 參與者手機最久要等到按「更新」才看得到；Service Worker 對這幾個 JSON 是「網路優先」，離線才用舊的。

## 一次性設定（只做一次）

GitHub 網頁 → 這個 repo → **Settings → Pages → Build and deployment → Source 選「GitHub Actions」**。
之後每次 push 到 `static` 就會自動發布。

## 本機開發

```bash
npm install
npm run dev:web          # http://localhost:4200
npm run validate         # 檢查 assets/content 的 JSON
npm test                 # 前端與 shared/engine 單元測試
npm run build:web        # 本機建置（正式用 --base-href /<repo 名稱>/，見 .github/workflows/pages.yml）
```

- **模擬資料**：`roster.json` 是 `npm run sim:roster` 產生的 1,000 人（編號 000001～001000、每桌 10 人）；`bingo.json`、`winners.json` 的 `demo: true` 會讓頁面顯示「示範資料」提示。換成真實資料時把 `demo` 拿掉。
- 賓果卡的種子在 `environment.base.ts` 的 `cardSalt`；**活動開始後不要改**，不然大家的卡會全部重洗。
- Git Bash 在 Windows 傳 `--base-href /xxx/` 會被轉成磁碟路徑，本機請加 `MSYS_NO_PATHCONV=1`。

## 已知限制

- 員工編號沒有密碼：知道別人的編號就看得到他的卡和座位。名冊是公開檔案，任何人都能下載。
- 沒有「先到先得」：同一階段多人連線時，由主持人現場決定（抽籤等）。
- `e2e/` 是伺服器版的 Playwright 測試，**靜態版尚未改寫**，不要拿來當檢查。
- 其他活動前待辦（網址、相框素材、實機測試）同 `master` 的 README。
