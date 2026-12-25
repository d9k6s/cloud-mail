# Cloud Mail Chrome 擴充功能

`mail-extension` 是 Cloud Mail 的 Manifest V3 正式版 Chrome 擴充功能，提供多信箱瀏覽、未讀徽章、Web Push 即時通知、WebSocket 輔助更新、純文字郵件檢視、快速寄信、信件刪除、裝置撤銷及可持續顯示的獨立小視窗。

## 1.3.0 即時更新

- 先更新 Worker，沿用現有的 `ws`（SQLite `MailHub`）與擴充功能裝置資料表，再更新擴充功能。若有反向代理，需轉送 `/realtime/extension` 的 WebSocket Upgrade、`Origin` 及 `Sec-WebSocket-Protocol`，請勿記錄票證或授權標頭。網頁 `/realtime` 仍使用原本的 Cookie 驗證。
- 擴充功能以裝置 Bearer 向 `POST /api/extension/realtime-ticket` 取得綁定來源、30 秒內限用一次的票證，透過子協定連線，只接收自己的新信提示。裝置需有 `mail.read` 與 `notification.receive`。伺服器在送出提示前重新檢查裝置與帳號；連線授權不超過該次存取權杖或裝置期限。
- 背景工作執行緒在連線後補拉，每次收到 `pong` 後 20 秒再送心跳，8 秒未回覆即重連。網路中斷時採 1 至 20 秒指數退避並加上隨機延遲。若拒絕授權或服務不可用，保留 Web Push 與每 5 分鐘的同步；下次同步可再嘗試連線。背景工作停止期間不保證即時送達。
- 三個來源共用同步游標。首次連結僅建立基準，不通知歷史信件；其後依郵件 ID 更新未讀徽章、系統通知和開啟中的收件列表。只在新信入庫時發出 WebSocket 提示，其他裝置的已讀、刪除等操作不會即時推播。設定頁「即時推播」顯示的是 Web Push 訂閱狀態，不代表 WebSocket 是否連線。

實機檢查：開啟獨立小視窗，選取特定信箱並寄入測試信，確認列表、角標及單次通知；接著斷網再恢復，確認補拉、不重複通知，最後撤銷裝置確認不再接收。另需在關閉小視窗後驗證 Web Push 背景喚醒和系統通知。

## 伺服器設定

1. 在 `mail-worker` 產生一次性的 VAPID 金鑰組：

   ```powershell
   pnpm exec web-push generate-vapid-keys
   ```

2. 將公鑰及聯絡資訊設定成 Worker 變數：

   ```toml
   [vars]
   VAPID_PUBLIC_KEY = "..."
   VAPID_SUBJECT = "mailto:admin@example.com"
   ```

3. 私鑰只能使用 Cloudflare Secret，不可寫入設定檔或版本控制：

   ```powershell
   pnpm wrangler secret put VAPID_PRIVATE_KEY
   ```

4. GitHub Actions 部署會直接對遠端 D1 套用 `mail-worker/migrations`；手動部署仍須執行既有 `/api/init/{jwt_secret}` 初始化流程。

## 本機安裝

1. 執行 `node scripts/validate.mjs`、`node --test` 與 `node scripts/package.mjs`。
2. 開啟 `chrome://extensions` 並啟用「開發人員模式」。
3. 選擇「載入未封裝項目」，指定本 `mail-extension` 資料夾。
4. 開啟工具列圖示，輸入 Cloud Mail HTTPS 網址及帳號密碼。密碼只用於建立裝置工作階段，不會保存在擴充功能儲存空間。
5. 按右上角的「↗」可開啟 `640 × 650` 獨立小視窗；再次按下會聚焦既有視窗並套用目前預設尺寸。

信件刪除必須在連結帳號時勾選刪除授權，且伺服器端使用者需具備 `email:delete` 權限；既有裝置工作階段需中斷後重新連結，才會取得新增的 `mail.delete` scope。

## GitHub Actions 自動建構

- 每次分支推送與 Pull Request 都會驗證、測試並建立 `cloud-mail-extension-<版本>.zip`，可從該次 Actions 執行的 Artifacts 下載，保留 30 天。
- ZIP 只包含 Chrome 執行時需要的 `manifest.json`、`src`、`icons` 與 `_locales`，不包含測試或開發腳本。
- 推送 `extension-v<版本>` 標籤時，標籤版本必須和 `manifest.json` 完全相同；Actions 會建立或更新同名 GitHub Release，並附加相同 ZIP。

例如 `manifest.json` 為 `1.2.0` 時：

```powershell
git tag extension-v1.2.0
git push origin extension-v1.2.0
```

也可在 Actions 頁面手動執行 **Validate Chrome extension**，建立目前版本的 Artifact，但手動執行不會建立 GitHub Release。

正式上架 Chrome Web Store 前，請固定擴充功能 ID、補齊商店隱私權說明，並以實際部署環境驗證 Web Push、背景喚醒與作業系統通知。
