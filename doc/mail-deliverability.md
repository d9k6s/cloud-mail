# 寄信品質與複測

## 先分清楚三種結果

- 測試截圖：技術 97/100，唯一明示扣分是主旨長度 0（−3）。SpamAssassin −0.1、Rspamd −0.6，受測封鎖名單 0/21。這不是收件匣保證。
- 當時 29 個信箱：收件匣 12、促銷 0、垃圾 15、其他 1、待回報 1。已回報 28 份中，垃圾 15 份；其中 Gmail 11/15、Outlook 1/1、Yahoo 1/2（另 1 待回報）、AOL 2/2。不要將待回報算為失敗，也不能把樣本當成所有收件人的比例。
- API 受理、接收伺服器接受、實際所在資料夾是三件事。截圖沒有原始 MIME，不能據此判斷是輸入空白、只剩測試比對標記、服務商組信，還是檢測端解析所致。寄件記錄也不能代替收件端原始標頭。

## 寫信時

1. Web 寫信 → 寄送按鈕旁的選單 → **寄送前檢查**。不寄信、不切換寄送模式。可核對主旨、首段純文字、圖片數及前 8 個不重複的網頁連結主機。這是編輯器內容的預覽，不是收件端畫面。
2. Web、擴充功能及其 Worker 入口要求單行、有內容的主旨。空白、只有不可見字元或僅有常見回覆／轉寄前綴都不接受；不以內文自動填主旨。Web 上限 998，快速寄信上限 500（JS 字串長度）。草稿可留空。擴充功能快速寄信另需文字內容，不提供 Web 圖文檢查。
3. 實際送出時 Web 重新從編輯器取 HTML 與純文字，避免沿用舊稿文字；API 未提供有效純文字時會嘗試從 HTML 擷取。沒有文字的圖片不會自動生成說明。圖文提示可返回修改或確認寄出，不會自動改寫連結。主旨約 60 字、連續驚嘆號、長串全大寫等是編輯提示，並非郵件協定限制。
4. 一般寄信、多人收件、分開寄送都不等於經同意的訂閱。分開寄給多人時會提醒退訂限制；不從人數推斷郵件性質，也不自動加上無效的 `List-Unsubscribe`。

## 網域與投遞

| 報告項目 | 判讀與下一步 |
| --- | --- |
| DKIM | 原信通過且對齊。依 [Resend 升級說明](https://resend.com/blog/resend-and-post-quantum-cryptography-for-email)，既有網域須等後台提供 2048 位元升級紀錄，按服務商指示發布、驗證後再切換。保留舊紀錄供在途信件驗證，不要自行換掉現有 TXT。 |
| Sender ID／SPF | SPF 驗證 SMTP `MAIL FROM` 等身分，並非直接查畫面上的 From。此樣本 `send` 子網域 SPF 通過且對齊。不要為消除 Sender ID 提醒，把單次共用 IP 加進根網域、建立第二筆 SPF，或覆蓋收信轉送所需的授權。 |
| DMARC | 樣本通過，維持 `p=reject`。以實際收件端的 `Authentication-Results` 核對 SPF、DKIM、DMARC 及對齊，不能只看 DNS。 |
| 收件匣位置 | 核對寄件服務商退信、投訴、延遲與拒收紀錄；有足夠寄送量時查看 Google Postmaster Tools。只寄給期待收到的人，保持穩定頻率，量增加時逐步調整。若退信或延遲增加先減量查原因，不依固定倍數灌信暖域。不同服務商與不同發信網域分開記錄。 |

## 最後一張圖：13 項未檢查不等於通過

| 項目 | 可做的改善與驗證界線 |
| --- | --- |
| 1. ARC 鏈 | 直接寄信不自行加 ARC。若實際重新傳遞收到的原信，另用受控信箱核對中繼端的 ARC 驗證與封印；手動寫一封轉寄信不是同一流程。 |
| 2. 已發布 DMARC 政策 | 一般身分驗證已通過，不代表完整大量寄件合規。訂閱發送網域與子網域須另外核對政策與對齊。 |
| 3. 一鍵取消訂閱 | 訂閱／行銷應使用有名單管理的寄送服務，提供內文退訂入口及 RFC 8058 的 HTTPS `List-Unsubscribe` 和 `List-Unsubscribe-Post`，由 DKIM 覆蓋兩標頭；驗證 POST 確實停寄、重複請求安全、GET 不退訂。此信箱未實作名單與停寄端點。 |
| 4. 大量郵件 TLS | Resend 預設嘗試 TLS，不支援時可回退明文；網域的 Configuration 可另設 Enforced TLS。先核對實際設定、收件端可信 `Received` 記錄及拒送風險。Worker 呼叫 API 的 HTTPS 不能證明下一跳 SMTP 加密。 |
| 5. 圖片 alt 文字 | Web 圖片對話框可填替代文字；缺漏時提示。純裝飾圖可保留空 alt，不用檔名冒充說明。 |
| 6. 連結可用性 | 本機提示非完整 HTTPS、夾帶帳密等問題；不發 HTTP 請求。僅對自己控制的公開測試頁另查狀態、憑證與轉址，不點擊私人、登入或一次性連結。 |
| 7. 短縮連結 | 提示部分常見短網址主機；改貼最終公開網址，不自動展開短網址。 |
| 8. 純文字與 HTML 平衡 | 目前樣本只有 39 字元的 HTML，不推論比例。含圖且文字少於 20 個 JS 字串單位時提醒；用收件端原始信比對 `text/plain`、`text/html` 的實際意義，不灌隱藏文字。 |
| 9. 圖片大小 | 依內嵌 Base64 估算，單張約超過 512 KiB 提醒壓縮；不是硬限制。外部或既存附件圖片不下載，需另核對實際大小。 |
| 10. 可見連結的目標 | Web 比對明示網址文字與 `href` 主機名稱，主機不同時提醒。按鈕文案不推測目的地。 |
| 11. 連結信譽 | 先核對列出的目的地主機，再由管理員確認已知網域的信譽。未查外部黑名單；既有收信威脅清單不代表已掃描寄件。 |
| 12. 預覽文字 | 預覽純文字前段，第一句說明用途，不插入隱藏文字。不同客戶端的截取方式可能不同。 |
| 13. Postmark SpamCheck | 截圖表示此項未啟用。避免將整封信交給額外第三方；若另有授權只用不含個資、憑證或私人連結的合成信。原報告的 SpamAssassin 結果不是 Postmark 實測。 |

連結檢查只看富文字中的 `a[href]`，不涵蓋裸文字網址、重新導向後的最終位址或寄件商後續改寫。未出現提示不表示連結安全。

## 可重現的複測

先更新 Worker，再更新 Web 和擴充功能；本次不需新增資料表。僅在獲准實寄時執行：

- **A：基本信。** 使用同一寄件人與服務商，取得新的測試收件地址和標記。保留測試頁指定的標記，另加可讀主旨；不要沿用舊標記。範例主旨：`Cloud Mail 會議安排確認 [本輪標記]`。內文：`您好，這封信是為了確認週三下午三點的專案會議。會議將討論本週進度與下一次交付內容。這是測試信，不需回覆。` 不放圖片、附件或網址。
- **B：圖文信。** 保持相同寄件設定與基本內容，另開新測試，加一張有 alt 的小圖和一個自有公開 HTTPS 測試頁；顯示網址和目的地主機一致。若需歸因，圖片與連結分兩輪各只改一項。不要為測分加入追蹤像素、假退訂或不必要的中繼。
- **核對。** 等待結果收齊，逐輪記錄時間、渠道、測試版本、解碼後 `Subject`、兩種內文、驗證結果及各信箱資料夾。若主旨仍為 0，比較寄件備份、服務商紀錄和受控收件端原始標頭；若收件端標頭完整但報告仍為 0，再核對標記處理與檢測端解析。分享結果前遮蔽地址、追蹤碼與個資。

## 本機驗證紀錄

2026-12-26，UTC+8。Windows / Node.js 24.22.3，`main` 基準 `a8d3abc` 加本次工作區變更。下列數字來自各指令的終端摘要，不含重跑次數。

| 時間 | 方法與證據位置 | 結果 |
| --- | --- | --- |
| 20:03 | 公開 DNS TXT 查詢，核對報告的寄件網域、`send`、`_dmarc` 與 `resend._domainkey` | 當時根網域 SPF 包含 `_spf.mx.cloudflare.net`，`send` 包含 `amazonses.com`，DMARC `p=reject; sp=reject`，DKIM 1024 位元。僅為當次快照。 |
| 20:12 | `mail-extension`：`node scripts/validate.mjs`、`node --test --test-reporter=spec`；另以 `node --check src/popup/popup.js` 檢查語法 | Manifest V3、三語及 16 項既有測試通過；不是瀏覽器實際操作。 |
| 20:12 | Node + LinkeDOM 擷取 `mail-vue/src/layout/write/index.vue` 寫信函式，模擬編輯器及確認框 | 預覽不切換模式、文字更新、Esc 取消、空主旨攔截均通過，模擬寄件呼叫 0 次。 |
| 20:15 | `mail-worker`：`node node_modules/vitest/vitest.mjs run --config vitest-extension.config.js` | 4 檔 36 項通過，含 `test/security-utils.spec.js`、`test/web-mail.spec.js` 的主旨、草稿、圖文與連結案例。 |
| 20:15 | `mail-vue`：`node node_modules/vite/bin/vite.js build --mode release --outDir ../mail-worker/dist --no-emptyOutDir` | 成功產生 `mail-worker/dist/index.html`，建置資源含「寄送前檢查」。保留舊產物；有 NODE_ENV 與大型 chunk 警告。 |
| 20:16 | `mail-worker`：`node node_modules/vitest/vitest.mjs run --config vitest-extension.integration.config.js` | 初次沙箱內日誌寫入與 D1 初始化受阻；允許寫入後 Miniflare `test/extension-api.integration.spec.js` 21 項通過，有依賴 sourcemap 警告。涵蓋站內寄信、回覆、轉寄及模擬 Cloudflare 和 Resend 請求，不是供應商實寄。 |

未部署、未改 DNS、未上傳或寄出信件。新版 UI、真實原始標頭、SMTP TLS、網址狀態、網域信譽及各服務商收件位置均待驗證。測試報告連結可能包含原信，勿公開分享。

參考：[測試服務](https://email-spam-tester.com/) · [Google 寄件規範](https://support.google.com/a/answer/81126) · [Yahoo 寄件規範](https://senders.yahooinc.com/best-practices/) · [Resend 網域](https://resend.com/docs/dashboard/domains/introduction) · [Resend TLS](https://resend.com/docs/dashboard/domains/tls) · [SPF](https://www.rfc-editor.org/rfc/rfc7208) · [一鍵退訂](https://www.rfc-editor.org/rfc/rfc8058)
