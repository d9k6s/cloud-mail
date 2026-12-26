import zhCN from './zh.js'
import {traditionalizeLocale} from './traditionalize.js'

const zhTW = traditionalizeLocale(zhCN)

zhTW.mailSettings = '郵件設定'
zhTW.emailSetting = '郵件收發與清理'
zhTW.subject = '主旨'
zhTW.emptySubjectMsg = '請輸入具體的單行主旨，不能只填空白或回覆、轉寄前綴。'
zhTW.sendCheck = {
    title: '寄出前請確認', proceed: '仍要寄出', edit: '返回編輯',
    review: '寄送前檢查', preview: '內文預覽：{text}', media: '圖片：{count} 張。連結主機（前 8 個）：{hosts}',
    scope: '僅在本機檢查內容，不會寄信或開啟連結。連結可用性、信譽與實際收件位置尚未驗證。',
    tagOnly: '主旨只有測試標記。請保留標記並補上郵件主旨。',
    subjectStyle: '建議主旨控制在 60 個字元內，避免全大寫或連續驚嘆號。',
    mailingList: '分開寄送不提供一鍵退訂。若是訂閱郵件，請改用支援退訂的服務，並在首句說明來意。',
    imageText: '圖片旁的文字較少。建議用文字說明重點，方便不顯示圖片的收件人閱讀。',
    imageAlt: '部分圖片缺少替代文字。請為傳達資訊的圖片填寫描述。',
    imageSize: '有內嵌圖片估計超過 512 KB，建議壓縮。',
    linkCheck: '請確認連結是完整有效的 HTTPS 網址，且不含登入資訊。',
    shortLink: '發現短網址，建議改用原始網址。',
    linkMismatch: '顯示的網址與實際連結的主機名稱不同，請核對。'
}
zhTW.screen = {
    title: '郵件安全', spam: '垃圾郵件', fraud: '疑似詐騙', normal: '正常郵件', suspect: '可疑郵件',
    unknown: '無法檢測', isolated: '郵件已隔離，僅顯示純文字。請勿開啟可疑網址。',
    release: '要移回收件匣並恢復顯示 HTML 和附件嗎？', off: '關閉', observe: '僅觀察', filter: '自動隔離',
    note: '分數達到門檻時會標記郵件。「僅觀察」仍會通知與轉寄，自動隔離的郵件則不會。',
    threshold: '分數門檻', retry: '重新載入郵件設定',
    feeds: '外部威脅清單', tw165: '臺灣 165 反詐騙清單', phishDestroy: 'PhishDestroy 釣魚網站清單',
    feedNote: '開啟檢測並勾選「疑似詐騙」後，系統會定期下載選取的清單，使用 KV 配額。',
    paused: '已暫停', noFeed: '目前沒有可用的清單', stale: '清單已過期，暫不使用',
    feedInfo: '{count} 筆 · 更新時間：{time}',
    stats: '最近 500 封收件的檢測結果', noStats: '尚無檢測結果', undo: '撤銷標記（不移動郵件）',
    advanced: '輔助檢測', aiTitle: '使用 Workers AI 複核',
    model: '個人貝氏學習', untrained: '樣本不足', neutral: '未加分', risk: '風險加分',
    learning: '僅使用個人最近標記的 100 封郵件。正常郵件與該類風險郵件各需至少 10 封。撤銷標記後，該郵件不再用於學習。',
    ai: '分數接近門檻時，系統會將部分遮蔽的郵件文字傳給 Cloudflare Workers AI，內容可能包含個人資料。全站每天最多複核 100 次，可能產生費用。'
}

export default zhTW
