import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import http from '@/axios/index.js';
import { emailDetail, emailLatest, emailList, emailSend } from '@/request/email.js';
import { allEmailDetail, allEmailLatest, allEmailList } from '@/request/all-email.js';
import { starList } from '@/request/star.js';
import { parseHTML } from 'linkedom';
import { hasSubject, inspectMessage } from '@/utils/send-check.js';
import en from '@/i18n/en.js';
import zh from '@/i18n/zh.js';
import zhTW from '@/i18n/zh-TW.js';

vi.mock('@/axios/index.js', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

describe('compose preflight', () => {
	const inspect = (html, fields = {}) => inspectMessage({ subject: '工作安排', text: '通知', ...fields },
		parseHTML(`<html><body>${html}</body></html>`).document.body);
	const check = (html, fields) => inspect(html, fields).warnings;

	it('previews a draft with a missing subject without making it sendable', () => {
		for (const subject of [undefined, null]) {
			expect(inspect('<p>通知</p>', { subject }).preview).toBe('通知');
			expect(hasSubject(subject)).toBe(false);
		}
	});

	it('shows a bounded body preview and only unique link hostnames, not tokens or credentials', () => {
		const result = inspect('<img alt="雲"><a href="https://example.org/?token=private">link</a><a href="https://name@example.org/test">link</a>',
			{ text: '  備忘\n' + '字'.repeat(100) });
		expect(result).toEqual({ preview: '備忘 ' + '字'.repeat(87), imageCount: 1, hosts: ['example.org'], warnings: ['linkCheck'] });
	});

	it('rejects empty or prefix-only subjects and warns about a lone test tag without modifying it', () => {
		for (const value of ['', '　\u200b', 'Re: 轉寄：', 'hello\nworld']) expect(hasSubject(value)).toBe(false);
		expect(hasSubject('Re: 工作安排')).toBe(true);
		expect(check('', { subject: 'est-123456ab' })).toEqual(['tagOnly']);
		expect(check('', { subject: '會議安排 est-123456ab' })).toEqual([]);
		for (const subject of ['A'.repeat(8), '注意！！', '字'.repeat(61)]) expect(check('', { subject })).toEqual(['subjectStyle']);
	});

	it('checks images, link destinations and separate delivery locally with translated warnings', () => {
		const warnings = check(`<img src="data:image/png;base64,${'A'.repeat(710000)}"><img src="cid:test">
			<a href="https://bit.ly/test">example.org</a><a href="/relative">Read</a>`,
			{ manyType: 'divide', receiveEmail: ['one@example.com', 'two@example.com'] });
		expect(warnings.sort()).toEqual(['imageAlt', 'imageSize', 'imageText', 'linkCheck', 'linkMismatch', 'mailingList', 'shortLink']);
		for (const locale of [en, zh, zhTW]) {
			for (const key of [...warnings, 'subjectStyle', 'tagOnly', 'title', 'proceed', 'edit', 'review', 'preview', 'media', 'scope']) {
				expect(locale.sendCheck[key]).toBeTruthy();
			}
		}
	});

	it('does not flag a short personal note or a descriptive image with a matching HTTPS link', () => {
		expect(check('<p>通知</p>')).toEqual([]);
		expect(check('<img src="cid:test" alt="會議室"><a href="https://example.com/">example.com</a><a href="mailto:a@example.com">Contact</a>',
			{ text: 'Please join us in meeting room 3.' })).toEqual([]);
	});
});

describe('web mail requests', () => {
	beforeEach(() => vi.clearAllMocks());

	it('drops stale reply ids from drafts without changing the original form', () => {
		for (const sendType of ['', 'forward', 'reply']) {
			const form = { sendType, emailId: 42, attachments: [] };
			emailSend(form);
			const [path, payload] = http.post.mock.lastCall;
			expect(path).toBe('/email/send');
			expect(form.emailId).toBe(42);
			if (sendType === 'reply') expect(payload.emailId).toBe(42);
			else expect(payload).not.toHaveProperty('emailId');
		}
	});

	it('requests only previews for every mailbox and both WebSocket catch-up paths', () => {
		emailList({ type: 0 });
		emailList({ type: 1 });
		emailList({ folderId: -2 });
		emailList({ folder: 'trash', size: 50, createTime: 'cursor' });
		starList(7, 50, { type: 'subject', text: 'search' });
		allEmailList({ size: 50 });
		emailLatest(7, 1, 0);
		allEmailLatest(7);
		expect(http.get).toHaveBeenCalledTimes(8);
		for (const [, { params }] of http.get.mock.calls) expect(params.full).toBe(0);
		expect(http.get.mock.calls[3][1].params).toMatchObject({ folder: 'trash', size: 50, createTime: 'cursor' });
		expect(http.get.mock.calls[4][1].params).toMatchObject({ searchType: 'subject', text: 'search' });
	});

	it('uses separate detail endpoints for personal and administrative mail', () => {
		emailDetail(7);
		allEmailDetail(8);
		expect(http.get.mock.calls).toEqual([
			['/email/detail', { params: { emailId: 7 } }],
			['/allEmail/detail', { params: { emailId: 8 } }]
		]);
	});
});

it.each(['wrangler', 'wrangler-action', 'wrangler-dev', 'wrangler-test', 'wrangler-extension-test'])(
	'enables Node HTTPS for Web Push in %s', name => {
		const config = readFileSync(new URL(`../${name}.toml`, import.meta.url), 'utf8');
		const flags = JSON.parse(config.match(/^compatibility_flags\s*=\s*(\[.*\])/m)[1]);
		expect(flags).toEqual(expect.arrayContaining(['nodejs_compat', 'enable_nodejs_http_modules']));
	}
);
