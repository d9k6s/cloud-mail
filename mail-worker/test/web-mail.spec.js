import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import http from '@/axios/index.js';
import { emailDetail, emailLatest, emailList, emailSend } from '@/request/email.js';
import { allEmailDetail, allEmailLatest, allEmailList } from '@/request/all-email.js';
import { starList } from '@/request/star.js';

vi.mock('@/axios/index.js', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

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
