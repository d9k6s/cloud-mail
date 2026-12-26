import { getDomain } from 'tldts';
import { parseHTML } from 'linkedom';
import { matchFeed, refreshFeed } from './feeds';
import { learn, review } from './learning';

export const defaults = {
	mode: 'observe', spam: true, fraud: true, spamThreshold: 50, fraudThreshold: 50,
	tw165: false, phishDestroy: false, learning: false, ai: false
};

export const securityFolders = { spam: -1, fraud: -2, normal: 0 };

export function validPolicy(input) {
	return input && Object.keys(input).length === Object.keys(defaults).length &&
		Object.keys(defaults).every(key => {
			if (key === 'mode') return ['off', 'observe', 'filter'].includes(input.mode);
			if (key.endsWith('Threshold')) return Number.isInteger(input[key]) && input[key] >= 25 && input[key] <= 100;
			return typeof input[key] === 'boolean';
		});
}

export async function getPolicy(env) {
	const row = await env.db.prepare('SELECT config FROM mail_security_policy WHERE id = 1').first();
	return { ...defaults, ...JSON.parse(row?.config || '{}') };
}

export async function refreshThreats(env, time) {
	const policy = await getPolicy(env);
	const source = new Date(time).getUTCHours() % 2 ? 'tw165' : 'phishDestroy';
	if (policy.mode !== 'off' && policy.fraud && policy[source]) await refreshFeed(env.kv, source);
}

function domain(host) {
	return host && (getDomain(host, { allowPrivateDomains: true }) || host);
}

function hostOf(value) {
	try {
		const url = new URL(value);
		if (['http:', 'https:'].includes(url.protocol)) return url.hostname.replace(/\.$/, '');
	} catch {}
}

function authResults(headers) {
	const field = headers?.find(header => header.key === 'authentication-results')?.value;
	if (!field || field.length > 4096) return {};
	const parts = field.toLowerCase().replace(/\([^()]*\)/g, ' ').split(';');
	if (parts.shift().trim() !== 'mx.cloudflare.net') return {};
	const result = {};
	for (const part of parts) {
		const match = part.trim().match(/^([a-z][\w-]*)\s*=\s*([a-z]+)(?:\s+[^;]*)?$/);
		if (!match) return {};
		const [, method, verdict] = match;
		if (!['dmarc', 'dkim', 'spf'].includes(method)) continue;
		if (method === 'dmarc' && result.dmarc) return {};
		if (!['pass', 'fail', 'none', 'neutral', 'softfail', 'temperror', 'permerror', 'policy'].includes(verdict)) return {};
		if (result[method] !== 'pass') result[method] = verdict;
	}
	return result;
}

export function inspect(mail, external) {
	const auth = external ? authResults(mail.headers) : {};
	const report = { spam: 0, fraud: 0, signals: [], auth, version: 1 };
	function add(signal, spam, fraud) {
		if (report.signals.includes(signal)) return;
		report.signals.push(signal);
		report.spam += spam;
		report.fraud += fraud;
	}
	if (auth.dmarc === 'fail') add('dmarc', 20, 30);
	if (auth.spf === 'fail' && auth.dkim === 'fail') add('auth', 15, 15);
	const sender = (mail.from?.address || mail.sendEmail || '').split('@').pop().toLowerCase();
	const reply = mail.replyTo?.[0]?.address?.split('@').pop().toLowerCase();
	if (sender && reply && domain(sender) !== domain(reply)) add('reply', 5, 20);
	const html = (mail.html || mail.content || '').slice(0, 65536);
	const document = html ? parseHTML(`<html><body>${html}</body></html>`).document : null;
	const text = [mail.subject?.slice(0, 1024), mail.text?.slice(0, 16384), document?.body?.textContent?.slice(0, 16384)]
		.join(' ').normalize('NFKC').replace(/[\u200B-\u200F\uFEFF]/g, '');
	const hosts = new Set();
	function track(host, link = true) {
		if (!host || hosts.size >= 10) return;
		const root = domain(host);
		hosts.add(root);
		let candidate = host;
		while (candidate !== root && candidate.endsWith('.' + root) && hosts.size < 10) {
			hosts.add(candidate);
			candidate = candidate.slice(candidate.indexOf('.') + 1);
		}
		if (!link) return;
		if (/^\d+\.\d+\.\d+\.\d+$|^\[/.test(host)) add('ip', 5, 20);
		if (/(?:^|\.)(?:microsoft\.com|google\.com|apple\.com|post\.gov\.tw|paypal\.com)\./i.test(host)) add('brand', 0, 40);
	}
	for (const anchor of Array.from(document?.querySelectorAll('a[href]') || []).slice(0, 40)) {
		const host = hostOf(anchor.getAttribute('href'));
		const label = anchor.textContent.trim();
		const shown = hostOf(/^[\w.-]+\.[a-z]{2,}(?:\/|$)/i.test(label) ? `https://${label}` : label);
		if (shown && host && domain(shown) !== domain(host)) add('link', 5, 35);
		track(host);
	}
	for (const match of text.matchAll(/https?:\/\/[^\s<>"'，。]+/gi)) {
		track(hostOf(match[0]));
		if (hosts.size >= 10) break;
	}
	if (sender.includes('.')) track(hostOf(`https://${sender}`), false);
	if (/限時優惠|限时优惠|特價促銷|優惠券|特价促销|折扣碼|flash sale|exclusive offer/i.test(text)) add('promo', 25, 0);
	if (/立即搶購|立即抢购|免費領取|免费领取|buy now|claim now/i.test(text)) add('sales', 20, 0);
	if (/退訂|取消訂閱|退订|unsubscribe/i.test(text)) add('bulk', 8, 0);
	if (/穩賺不賠|稳赚不赔|保證獲利|保证获利|高額回報|guaranteed profits?/i.test(text)) add('investment', 45, 40);
	if (/緊急|立即|馬上|紧急|urgent|immediately|即將停用/i.test(text)) add('urgent', 0, 10);
	if (/(?:更改|變更|新的|更换|变更).{0,10}(?:銀行帳戶|收款帳號|汇款账户|銀行賬戶)|(?:匯款|轉帳|转账|汇款).{0,12}(?:新|指定)|new bank account/i.test(text)) add('payment', 0, 40);
	if (/不方便接電話|不要打電話|不能接听|do not call/i.test(text)) add('secret', 0, 20);
	if (/(?:請|请|立即|要求).{0,10}(?:提供|回覆|输入|輸入|提交).{0,10}(?:密碼|密码|驗證碼|验证码|OTP)|confirm your password/i.test(text)) add('credentials', 0, 40);
	if (/(?:包裹|郵件|快遞|快递|parcel).{0,30}(?:補繳|补缴|運費|运费|redelivery fee)/i.test(text)) add('parcel', 0, 45);
	if (mail.attachments?.some(item => /\.(exe|scr|js|vbs|hta|cmd|bat|lnk|iso|ps1)\s*$/i.test(item.filename))) add('attachment', 15, 50);
	return { report, hosts, text };
}

export async function prepareScan(env, mail, external = false) {
	try {
		const policy = await getPolicy(env);
		if (policy.mode === 'off') return async () => ({});
		const { report, hosts, text } = inspect(mail, external);
		for (const source of ['tw165', 'phishDestroy']) {
			if (!policy.fraud || !policy[source] || !hosts.size) continue;
			const hit = await matchFeed(env.kv, source, hosts).catch(() => null);
			if (hit === null) report.signals.push(`${source}Unavailable`);
			if (hit) {
				report.signals.push(source);
				report.fraud += 85;
			}
		}
		const labels = ['spam', 'fraud'];
		for (const label of labels) {
			if (!policy[label]) report[label] = 0;
		}
		if (policy.ai && labels.every(label => report[label] < policy[label + 'Threshold']) &&
			labels.some(label => report[label] >= policy[label + 'Threshold'] - 15)) {
			report.ai = await review(env, text).catch(() => 'unavailable');
			if (labels.includes(report.ai) && report[report.ai] >= 10) {
				report[report.ai] += 15;
				report.signals.push('ai:' + report.ai);
			}
		}
		return async userId => {
			const personal = { ...report, signals: [...report.signals], mode: policy.mode };
			if (policy.learning && userId > 0) {
				personal.learning = await learn(env.db, userId, mail).catch(() => 'unavailable');
			}
			for (const label of labels) {
				if (policy[label] && personal.learning?.[label] === 'risk') {
					personal[label] += 20;
					personal.signals.push('bayes:' + label);
				}
				personal[label] = Math.min(100, personal[label]);
			}
			personal.verdict = personal.fraud >= policy.fraudThreshold ? 'fraud'
				: personal.spam >= policy.spamThreshold ? 'spam'
					: Math.max(personal.spam, personal.fraud) >= 25 ? 'suspect' : 'normal';
			const folderId = policy.mode === 'filter' ? securityFolders[personal.verdict] || 0 : 0;
			return { securityReport: personal, folderId };
		};
	} catch {
		console.warn('Mail scan unavailable');
		return async () => ({ securityReport: { verdict: 'unknown', signals: ['unavailable'] } });
	}
}

export async function scan(env, mail, external = false, userId = 0) {
	const classify = await prepareScan(env, mail, external);
	return classify(userId);
}
