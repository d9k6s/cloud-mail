import { describe, expect, it, vi } from 'vitest';
import { review } from '../src/mail-security/learning';
import PostalMime from 'postal-mime';
import { inspect, scan } from '../src/mail-security/scan';
import { refreshFeed, matchFeed } from '../src/mail-security/feeds';

const policyEnv = config => ({
	db: { prepare: () => ({ first: async () => ({ config: JSON.stringify(config) }) }) }
});

describe('Mail screening', () => {
	it('checks intermediate domains without crossing private suffixes', () => {
		const { hosts, report } = inspect({ text: 'https://a.b.c.github.io', sendEmail: 'hello@google.com.example.org' });
		expect([...hosts]).toContain('b.c.github.io');
		expect([...hosts]).not.toContain('github.io');
		expect(report.signals).not.toContain('brand');
	});

	it('limits AI input and falls back on invalid output, timeout or failure', async () => {
		const run = vi.fn().mockResolvedValueOnce({ response: '{"label":"fraud","extra":1}' })
			.mockRejectedValueOnce(new Error()).mockImplementationOnce(() => new Promise(() => {}));
		const env = { ...policyEnv({}), ai: { run } };
		expect(await review(env, 'test@example.org https://example.org 123456 ' + '字'.repeat(900))).toBe('unavailable');
		const input = run.mock.calls[0][1];
		expect(input.max_tokens).toBe(16);
		expect(input.messages[1].content).not.toMatch(/example|123456/);
		expect(input.messages[1].content.length).toBeLessThan(800);
		expect(await review(env, 'test')).toBe('unavailable');
		vi.useFakeTimers();
		try {
			const pending = review(env, 'test');
			await vi.advanceTimersByTimeAsync(2001);
			expect(await pending).toBe('unavailable');
		} finally {
			vi.useRealTimers();
		}
	});

	it('isolates only in filter mode, with fraud taking precedence', async () => {
		const text = '限時優惠 立即搶購 退訂';
		expect((await scan(policyEnv({}), { text })).folderId).toBe(0);
		const env = policyEnv({ mode: 'filter' });
		expect((await scan(env, { text })).folderId).toBe(-1);
		expect((await scan(env, { text: text + ' 請立即提供密碼' })).folderId).toBe(-2);
		expect(await scan(policyEnv({ mode: 'off' }), { text })).toEqual({});
		expect((await scan({}, { text })).securityReport.verdict).toBe('unknown');
	});
	it('preserves split UTF-8 and uses only the first auth field on the MX path', async () => {
		const header = 'Authentication-Results: mx.cloudflare.net; dmarc=fail\r\nAuthentication-Results: mx.cloudflare.net; dmarc=pass\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n';
		const bytes = new TextEncoder().encode(header + '請立即匯款至新的銀行帳戶');
		const mail = await PostalMime.parse(new ReadableStream({
			start(controller) {
				controller.enqueue(bytes.slice(0, header.length + 1));
				controller.enqueue(bytes.slice(header.length + 1));
				controller.close();
			}
		}));
		expect(mail.text).toContain('請立即匯款');
		expect(inspect(mail, true).report.auth.dmarc).toBe('fail');
		expect(inspect(mail, false).report.auth).toEqual({});
		mail.headers.unshift({ key: 'authentication-results', value: 'other.example; dmarc=pass' });
		expect(inspect(mail, true).report.auth).toEqual({});
	});

	it('distinguishes bulk, credential theft and ordinary OTP without rejecting mail', async () => {
		const check = text => scan(policyEnv({}), { text });
		expect(await check('您的驗證碼 123456，請勿提供給他人')).toMatchObject({ securityReport: { verdict: 'normal' } });
		expect(await check('限時優惠 立即搶購 退訂')).toMatchObject({ securityReport: { verdict: 'spam', mode: 'observe' } });
		expect(await check('請立即提供您的密碼')).toMatchObject({ securityReport: { verdict: 'fraud' } });
		const { report } = inspect({ html: '<a href="https://two.github.io/">https://one.github.io</a>', attachments: [{ filename: 'invoice.pdf.exe' }] });
		expect(report.signals).toEqual(['link', 'attachment']);
	});

	it.each(['tw165', 'phishDestroy'])('publishes only complete %s shards', async source => {
		const storage = new Map();
		const kv = {
			put: async (key, value) => storage.set(key, value),
			get: async (key, format) => format ? JSON.parse(storage.get(key) || 'null') : storage.get(key)
		};
		const rows = Array.from({ length: 120 }, (_, index) => `sample${index}.example`);
		const body = source === 'tw165' ? '民國年月,網域,網站性質\n"115,12","測試.example",其他\n' + rows.map(host => `11512,"${host}",其他`).join('\n') : rows.join('\n');
		await expect(refreshFeed(kv, source, async () => new Response('not a list'))).rejects.toThrow();
		expect(storage.size).toBe(0);
		await refreshFeed(kv, source, async () => new Response(body));
		expect(await matchFeed(kv, source, ['sample2.example'])).toBe(true);
		if (source === 'tw165') expect(await matchFeed(kv, source, [new URL('https://測試.example').hostname])).toBe(true);
		expect(await matchFeed(kv, source, ['sample2.example.net'])).toBe(false);
	});
});
