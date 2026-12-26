import zhCN from './zh.js'
import {traditionalizeLocale} from './traditionalize.js'

const zhTW = traditionalizeLocale(zhCN)

zhTW.mailSettings = '郵件設定'
zhTW.emailSetting = '郵件收發與清理'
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
