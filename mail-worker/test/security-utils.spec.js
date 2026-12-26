import { describe, expect, it } from 'vitest';
import cryptoUtils from '../src/utils/crypto-utils';
import { escapeHtml, sanitizeEmailHtml } from '../src/utils/html-sanitizer';
import { validateSendEmailInput } from '../src/utils/email-input-utils';
import { buildContentSecurityPolicy, createContentSecurityPolicyNonce } from '../src/security/content-security-policy';

describe('security utilities', () => {
	const message = { accountId: 1, receiveEmail: ['test@example.com'], subject: 'test', text: 'hello' };

	it('requires a descriptive single-line subject without removing meaningful Unicode', () => {
		const send = subject => validateSendEmailInput({ ...message, subject });
		for (const value of [null, undefined, [], {}, '', '　 ', '\u200B\u2060', 'Re: FW： ', '回覆：', '轉寄: ', 'line\r\nBcc: x', 'a\u0000b']) {
			expect(() => send(value)).toThrow(/subject/);
		}
		expect(() => send('字'.repeat(999))).toThrow(/too long/);
		expect(send('  Re: 工程師 👩‍💻 est-abc12345  ').subject).toBe('Re: 工程師 👩‍💻 est-abc12345');
	});

	it('derives missing plain text from HTML but keeps an explicit alternative and the size limit', () => {
		const content = '<style>p{color:red}</style><p>今天 &amp; 明天</p><script>bad()</script>';
		expect(validateSendEmailInput({ ...message, content, text: ' ' }).text).toBe('今天 & 明天');
		expect(validateSendEmailInput({ ...message, content }).text).toBe('hello');
		expect(() => validateSendEmailInput({ ...message, content: 'a'.repeat(1048577), text: '' })).toThrow(/too large/);
	});

	it.each(['', 'new', 'forward'])('ignores legacy and stale reply ids for sendType "%s"', sendType => {
		for (const emailId of [undefined, 0, '0', 17]) {
			const payload = validateSendEmailInput({ ...message, sendType, emailId });
			expect(payload.sendType).toBe('new');
			expect(payload.emailId).toBeUndefined();
		}
	});

	it('requires a positive integer id only for replies', () => {
		const reply = emailId => validateSendEmailInput({ ...message, sendType: 'reply', emailId });
		for (const id of [undefined, null, '', 0, -1, 1.5, true, [1], '1e2', '9007199254740992']) {
			expect(() => reply(id)).toThrow('Invalid reply email id');
		}
		expect(reply('17')).toMatchObject({ sendType: 'reply', emailId: 17 });
		expect(reply(17).emailId).toBe(17);
	});

	it('removes executable email markup and preserves safe content', () => {
		const html = `<div style="color: #333; background:url(javascript:alert(1)); width: expression(alert(1))" onclick="alert(1)">
			<script>alert(1)</script><svg onload="alert(1)"></svg>
			<a href="javascript:alert(1)">bad</a><a href="https://example.com/a">safe</a>
			<img src="{{domain}}attachments/abc.png" onerror="alert(1)">
		</div>`;
		const sanitized = sanitizeEmailHtml(html);
		expect(sanitized).not.toMatch(/script|svg|onclick|onerror|javascript|expression|background\s*:/i);
		expect(sanitized).toContain('style="color: #333"');
		expect(sanitized).toContain('https://example.com/a');
		expect(sanitized).toContain('{{domain}}attachments/abc.png');
		expect(sanitized).toContain('rel="noopener noreferrer nofollow"');
	});

	it('preserves standard HTML email presentation without allowing active CSS', () => {
		const html = `<style>
			.preheader { display: none; max-height: 0; overflow: hidden; }
			@media (max-width: 620px) { .email-shell { width: 100% !important; } }
		</style>
		<div class="preheader" style="display:none;max-height:0;overflow:hidden">Preview text</div>
		<table role="presentation" width="100%" bgcolor="#ffffff" cellspacing="0" cellpadding="0">
			<tr><td align="center">
				<table class="email-shell" role="presentation" width="600" style="width:600px;max-width:100%;margin:0 auto;border-collapse:collapse;background-image:url(https://example.com/hero.png)">
					<tr><td style="padding:24px;border:1px solid #ddd;border-radius:8px;text-align:center">
						<a href="https://example.com/task" style="display:inline-block;background:#e44332;color:#fff;padding:12px 20px;text-decoration:none">View task</a>
					</td></tr>
				</table>
			</td></tr>
		</table>`;

		const sanitized = sanitizeEmailHtml(html);
		expect(sanitized).toContain('class="preheader"');
		expect(sanitized).toContain('display: none');
		expect(sanitized).toContain('@media (max-width: 620px)');
		expect(sanitized).toContain('width: 600px');
		expect(sanitized).toContain('border-radius: 8px');
		expect(sanitized).toContain('background: #e44332');
		expect(sanitized).toContain('background-image: url(https://example.com/hero.png)');
		expect(sanitized).toContain('bgcolor="#ffffff"');
		expect(sanitized).toContain('role="presentation"');
		expect(sanitizeEmailHtml(sanitized)).toBe(sanitized);
	});

	it('escapes plain-text templates', () => {
		expect(escapeHtml(`<img src=x onerror='x'>`)).toBe('&lt;img src=x onerror=&#39;x&#39;&gt;');
	});

	it('uses an iterated password hash and verifies legacy hashes for migration', async () => {
		const password = 'correct horse battery staple';
		const { salt, hash } = await cryptoUtils.hashPassword(password);
		expect(hash).toMatch(/^pbkdf2-sha256\$100000\$/);
		expect(await cryptoUtils.verifyPassword(password, salt, hash)).toBe(true);
		expect(await cryptoUtils.verifyPassword('wrong password', salt, hash)).toBe(false);
		expect(await cryptoUtils.verifyPassword(password, salt, 'pbkdf2-sha256$600000$invalid')).toBe(false);

		const legacy = await cryptoUtils.genHashPassword(password, salt);
		expect(await cryptoUtils.verifyPassword(password, salt, legacy)).toBe(true);
		expect(cryptoUtils.needsRehash(legacy)).toBe(true);
	});

	it('rejects malformed or oversized outbound email input', () => {
		expect(() => validateSendEmailInput({ accountId: 1, receiveEmail: [], content: '', text: '', attachments: [] })).toThrow();
		expect(() => validateSendEmailInput({
			accountId: 1,
			receiveEmail: ['user@example.com'],
			subject: 'Attachment',
			content: '',
			text: '',
			attachments: [{ filename: 'bad.bin', content: 'not base64!' }]
		})).toThrow();
	});

	it('uses a per-response nonce while allowing required Cloudflare scripts', () => {
		const firstNonce = createContentSecurityPolicyNonce();
		const secondNonce = createContentSecurityPolicyNonce();
		const policy = buildContentSecurityPolicy(firstNonce);
		const scriptDirective = policy.split('; ').find(value => value.startsWith('script-src '));

		expect(firstNonce).toMatch(/^[0-9a-f]{32}$/);
		expect(secondNonce).not.toBe(firstNonce);
		expect(scriptDirective).toContain(`'nonce-${firstNonce}'`);
		expect(scriptDirective).toContain('https://challenges.cloudflare.com');
		expect(scriptDirective).toContain('https://static.cloudflareinsights.com');
		expect(scriptDirective).not.toContain("'unsafe-inline'");
		expect(policy).toContain('https://cloudflareinsights.com');
	});
});
