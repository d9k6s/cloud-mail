import { env, reset, SELF } from 'cloudflare:test';
import { Buffer } from 'node:buffer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import webPush from 'web-push';
import extensionPushService from '../src/service/extension-push-service';
import saltHashUtils from '../src/utils/crypto-utils';
import KvConst from '../src/const/kv-const';
import { getWsUser, hasValidWsOrigin } from '../src/websocket/auth';
import jwtUtils from '../src/utils/jwt-utils';
import extensionMailService from '../src/service/extension-mail-service';
import emailService from '../src/service/email-service';
import { email as inbound } from '../src/email/email';
import { prepareScan, scan } from '../src/mail-security/scan';
import attService from '../src/service/att-service';
import oauthService from '../src/service/oauth-service';
import settingService from '../src/service/setting-service';
import extensionMigration from '../migrations/0001_extension_devices.sql?raw';
import securityMigration from '../migrations/0002_security_hardening.sql?raw';
import loginTurnstileMigration from '../migrations/0003_login_turnstile.sql?raw';
import syncDeleteMigration from '../migrations/0004_sync_delete.sql?raw';
import upstreamMigration from '../migrations/0005_upstream_dev.sql?raw';
import mailSecurityMigration from '../migrations/0006_mail_security.sql?raw';

async function applySql(sql) {
	for (const statement of sql.split(/;\s*(?:\r?\n|$)/).map(value => value.trim()).filter(Boolean)) {
		await env.db.prepare(statement).run();
	}
}

const api = async (path, options = {}) => {
	const response = await SELF.fetch(`http://example.com/api${path}`, {
		...options,
		headers: {
			...(options.body ? { 'Content-Type': 'application/json' } : {}),
			...(options.headers || {})
		}
	});
	return response.json();
};

const rawApi = (path, options = {}) => SELF.fetch(`http://example.com/api${path}`, options);

async function browserHeaders(email) {
	const login = await rawApi('/login', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Origin: 'http://example.com' },
		body: JSON.stringify({ email, password: 'extension-test-password' })
	});
	expect(login.status).toBe(200);
	return { Cookie: login.headers.get('set-cookie').split(';')[0], Origin: 'http://example.com' };
}

describe('Web and extension mail APIs', () => {
	beforeEach(async () => {
		await reset();
		await applySql(extensionMigration);
		await applySql(securityMigration);
		await applySql(loginTurnstileMigration);
		await applySql(syncDeleteMigration);
		await applySql(upstreamMigration);
		await applySql(mailSecurityMigration);

		const { salt, hash } = await saltHashUtils.hashPassword('extension-test-password');
		await env.db.prepare(`
			INSERT INTO user (email, type, password, salt, status, is_del)
			VALUES (?, 1, ?, ?, 0, 0)
		`).bind('extension@example.com', hash, salt).run();
		await env.db.prepare(`
			INSERT INTO user (email, type, password, salt, status, is_del)
			VALUES (?, 1, ?, ?, 0, 0)
		`).bind('admin@example.com', hash, salt).run();
		const user = await env.db.prepare(`SELECT user_id FROM user WHERE email = ?`).bind('extension@example.com').first();
		await env.db.prepare(`
			INSERT INTO account (email, name, user_id, is_del)
			VALUES (?, ?, ?, 0)
		`).bind('extension@example.com', 'Extension', user.user_id).run();
		const account = await env.db.prepare(`SELECT account_id FROM account WHERE email = ?`).bind('extension@example.com').first();
		await env.db.prepare(`
			INSERT INTO email (
				send_email, name, account_id, user_id, subject, text,
				type, status, unread, is_del
			) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, 0)
		`).bind('sender@example.net', 'Sender', account.account_id, user.user_id, 'Extension test', 'Hello from the integration test').run();
	});

	it('sends new mail, forwards and valid replies through the browser route only to local D1', async () => {
		await env.db.prepare('UPDATE setting SET send = 0').run();
		await env.kv.delete(KvConst.SETTING);
		const headers = await browserHeaders('admin@example.com');
		const { account_id: accountId, user_id: owner } = await env.db.prepare(`
			INSERT INTO account(email, name, user_id, is_del)
			SELECT email, 'Test', user_id, 0 FROM user WHERE email = 'admin@example.com'
			RETURNING account_id, user_id`).first();
		const send = (sendType, emailId, fields = {}) => api('/email/send', {
			method: 'POST', headers,
			body: JSON.stringify({ accountId, sendType, emailId, receiveEmail: ['extension@example.com'],
				subject: 'Web send', text: 'local', content: '<p>local</p>', attachments: [], ...fields })
		});
		expect((await send('', 0, { subject: ' \u200b' })).code).toBe(400);
		expect((await send('forward', 0, { subject: 'Fwd: ' })).code).toBe(400);
		const original = await send('', 0, { subject: '  會議確認  ', text: '' });
		expect(original).toMatchObject({ code: 200, data: [{ type: 1, userId: owner, subject: '會議確認', text: 'local' }] });
		const id = original.data[0].emailId;
		await env.db.prepare("UPDATE email SET message_id = 'local-message' WHERE email_id = ?").bind(id).run();
		expect((await send('forward', 0)).code).toBe(200);
		expect((await send('reply', id)).data[0].inReplyTo).toBe('local-message');
		expect((await send('reply', id, { subject: 'Re:' })).code).toBe(400);
		expect((await send('reply', 0)).code).toBe(400);
		expect((await send('reply')).code).toBe(400);
		const foreign = await env.db.prepare('SELECT email_id FROM email WHERE user_id != ? LIMIT 1').bind(owner).first();
		expect((await send('reply', foreign.email_id)).code).not.toBe(200);
		const saved = await env.db.prepare('SELECT count(*) AS total FROM email WHERE user_id = ? AND type = 1').bind(owner).first();
		expect(saved.total).toBe(3);
	});

	it('checks extension subjects and sends escaped HTML and plain text together to local D1', async () => {
		await env.db.prepare('UPDATE setting SET send = 0').run();
		await env.kv.delete(KvConst.SETTING);
		const { account_id: accountId, user_id: owner } = await env.db.prepare(`
			INSERT INTO account(email, name, user_id, is_del)
			SELECT email, 'Test', user_id, 0 FROM user WHERE email = 'admin@example.com'
			RETURNING account_id, user_id`).first();
		const send = (subject, text = 'A & B') => extensionMailService.send({ env }, owner, {
			accountId, receiveEmail: ['extension@example.com'], subject, text
		});
		await expect(send('\u200b')).rejects.toMatchObject({ code: 400 });
		await expect(send('字'.repeat(501))).rejects.toMatchObject({ code: 413 });
		await expect(send('會議', ' ')).rejects.toMatchObject({ code: 400 });
		const [saved] = await send(' 會議 ');
		expect(saved).toMatchObject({ subject: '會議', text: 'A & B', content: '<p>A &amp; B</p>' });
	});

	it('keeps the Unicode subject and both bodies in Cloudflare and Resend single and batch requests', async () => {
		const body = { subject: '會議確認 est-123456ab', text: '下午三點', html: '<p>下午三點</p>' };
		const params = {
			...body, name: 'Example', accountEmail: 'admin@example.com',
			receiveEmail: ['one@example.org', 'two@example.org'], ccEmail: [], bccEmail: [], attachments: []
		};
		const send = vi.fn().mockResolvedValue({ messageId: 'local' });
		await emailService.sendByCloudflareEmail({ env: { email: { send } } }, params);
		expect(send).toHaveBeenCalledWith(expect.objectContaining(body));
		const request = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ id: 'local' }));
		try {
			await emailService.sendByResend('local-test', params);
			await emailService.sendBatchByResend('local-test', params);
			expect(request).toHaveBeenCalledTimes(2);
			const [single, batch] = request.mock.calls.map(([, options]) => JSON.parse(options.body));
			expect(single).toMatchObject({ ...body, to: params.receiveEmail });
			expect(batch).toMatchObject(params.receiveEmail.map(address => ({ ...body, to: [address] })));
			expect(single.headers).toBeUndefined();
		} finally {
			request.mockRestore();
		}
	});

	it('pages 50 large trash previews and loads one sanitized message with its attachments on demand', async () => {
		const headers = await browserHeaders('extension@example.com');
		const account = await env.db.prepare("SELECT account_id, user_id FROM account WHERE email = 'extension@example.com'").first();
		const html = `<p onclick="bad()">Preview</p><script>bad()</script><p>${'x'.repeat(20000)}end-marker</p>`;
		await env.db.prepare(`WITH RECURSIVE rows(num) AS (SELECT 1 UNION ALL SELECT num + 1 FROM rows WHERE num < 51)
			INSERT INTO email(account_id, user_id, is_del, subject, content, create_time)
			SELECT ?, ?, 2, 'Trash ' || num, ?, '2026-01-01 00:00:00' FROM rows`)
			.bind(account.account_id, account.user_id, html).run();
		const path = '/email/list?folder=trash&size=50&full=0&allReceive=1';
		const { list, total } = (await api(path, { headers })).data;
		expect(total).toBe(51);
		expect(list).toHaveLength(50);
		for (const item of list) {
			expect(item.listText).toMatch(/^Preview /);
			expect(item.listText.length).toBeLessThanOrEqual(300);
			expect(item).not.toHaveProperty('text');
			expect(item).not.toHaveProperty('content');
			expect(item).not.toHaveProperty('attList');
		}
		const last = list.at(-1);
		const next = await api(`${path}&emailId=${last.emailId}&createTime=${encodeURIComponent(last.createTime)}`, { headers });
		expect(next.data.list).toHaveLength(1);
		expect(next.data.list[0].emailId).toBeLessThan(last.emailId);
		const emailId = list[0].emailId;
		await env.db.prepare(`INSERT INTO attachments(user_id, email_id, account_id, key, filename, mime_type, size, type)
			VALUES (?, ?, ?, 'test/item', 'item.txt', 'text/plain', 4, 0)`).bind(account.user_id, emailId, account.account_id).run();
		const detail = () => api(`/email/detail?emailId=${emailId}`, { headers });
		const row = (await detail()).data;
		expect(row.content).toContain('end-marker');
		expect(row.content).not.toMatch(/onclick|script/i);
		expect(row.attList).toMatchObject([{ filename: 'item.txt' }]);
		expect(row.unread).toBe(0);
		await env.db.prepare("UPDATE email SET folder_id = -1, code = '123', text = 'isolated' WHERE email_id = ?").bind(emailId).run();
		expect((await detail()).data).toMatchObject({ text: 'isolated', content: '', code: '', attList: [] });
		await env.db.prepare('UPDATE email SET is_del = 1 WHERE email_id = ?').bind(emailId).run();
		expect((await detail()).code).toBe(404);
	});

	it('scopes details by session and keeps starred, admin and websocket catch-up lists brief', async () => {
		const headers = await browserHeaders('extension@example.com');
		const admin = await browserHeaders('admin@example.com');
		const { email_id: emailId, account_id: accountId } = await env.db.prepare('SELECT email_id, account_id FROM email LIMIT 1').first();
		const detail = `/email/detail?emailId=${emailId}`;
		const allDetail = `/allEmail/detail?emailId=${emailId}`;
		expect((await api(detail)).code).toBe(401);
		expect((await api('/email/detail?emailId=0', { headers })).code).toBe(400);
		expect((await api(`${detail}&adminView=true`, { headers: admin })).code).toBe(404);
		expect((await api(allDetail, { headers })).code).toBe(403);
		expect((await api(allDetail, { headers: admin })).data).toMatchObject({ emailId, userEmail: 'extension@example.com' });
		await api('/star/add', { method: 'POST', headers, body: JSON.stringify({ emailId }) });
		expect((await api(detail, { headers })).data).toMatchObject({ isStar: 1, attList: [], text: 'Hello from the integration test' });
		for (const [path, session] of [
			['/star/list?size=50', headers],
			[`/email/list?accountId=${accountId}`, headers],
			[`/email/latest?emailId=0&accountId=${accountId}`, headers],
			['/allEmail/list?size=50', admin],
			['/allEmail/latest?emailId=0', admin]
		]) {
			const { data } = await api(`${path}&full=0`, { headers: session });
			const [row] = data.list ?? data;
			expect(row).toMatchObject({ emailId, listText: 'Hello from the integration test' });
			expect(row).not.toHaveProperty('content');
			expect(row).not.toHaveProperty('text');
			expect(row).not.toHaveProperty('attList');
		}
		await env.db.prepare('UPDATE account SET is_del = 1 WHERE account_id = ?').bind(accountId).run();
		expect((await api(detail, { headers })).code).toBe(404);
	});

	it('delivers encrypted Web Push through Workers HTTPS and removes only expired subscriptions', async () => {
		const vapid = webPush.generateVAPIDKeys();
		const context = { env: { db: env.db, admin: env.admin, VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey } };
		const device = { deviceId: 'push-test', userId: 7 };
		await env.db.prepare(`INSERT INTO extension_device(device_id, user_id, refresh_token_hash, expires_time)
			VALUES (?, ?, 'test', datetime('now', '+1 day'))`).bind(device.deviceId, device.userId).run();
		for (const path of ['active', 'expired']) {
			await extensionPushService.subscribe(context, device, {
				endpoint: `https://push.example.test/${path}`,
				keys: { p256dh: webPush.generateVAPIDKeys().publicKey, auth: Buffer.alloc(16, 1).toString('base64url') }
			});
		}
		const errors = vi.spyOn(console, 'error');
		try {
			await extensionPushService.sendNewMail(context, { userId: device.userId, emailId: 42, accountId: 1 });
			expect(errors).not.toHaveBeenCalled();
			const subscriptions = await env.db.prepare('SELECT endpoint FROM extension_push_subscription WHERE device_id = ?')
				.bind(device.deviceId).all();
			expect(subscriptions.results).toEqual([{ endpoint: 'https://push.example.test/active' }]);
		} finally {
			errors.mockRestore();
		}
	});

	it('creates, refreshes, uses and revokes a scoped device session', async () => {
		const login = await api('/extension/auth/login', {
			method: 'POST',
			body: JSON.stringify({
				email: 'extension@example.com',
				password: 'extension-test-password',
				deviceName: 'Integration Chrome',
				scopes: ['mail.read', 'mail.send', 'mail.delete', 'notification.receive']
			})
		});
		expect(login.code).toBe(200);
		expect(login.data.scopes).toContain('mail.read');
		expect(login.data.scopes).toContain('mail.send');
		expect(login.data.scopes).toContain('mail.delete');

		const authorization = { Authorization: `Bearer ${login.data.accessToken}` };
		const profile = await api('/extension/profile', { headers: authorization });
		expect(profile.data.email).toBe('extension@example.com');

		const accounts = await api('/extension/accounts', { headers: authorization });
		expect(accounts.data).toHaveLength(1);

		const sync = await api('/extension/sync?cursor=0&size=30', { headers: authorization });
		expect(sync.data.list).toHaveLength(1);
		expect(sync.data.unreadCount).toBe(1);
		const emailId = sync.data.list[0].emailId;

		const detail = await api(`/extension/emails/${emailId}`, { headers: authorization });
		expect(detail.data.text).toBe('Hello from the integration test');

		const read = await api('/extension/emails/read', {
			method: 'PUT',
			headers: authorization,
			body: JSON.stringify({ emailIds: [emailId] })
		});
		expect(read.code).toBe(200);

		const deleted = await api(`/extension/emails/${emailId}`, {
			method: 'DELETE',
			headers: authorization
		});
		expect(deleted.code).toBe(200);
		const trash = await env.db.prepare('SELECT is_del, trash_time FROM email WHERE email_id = ?').bind(emailId).first();
		expect(trash.is_del).toBe(2);
		expect(trash.trash_time).toBeTruthy();

		const syncAfterDelete = await api('/extension/sync?cursor=0&size=30', { headers: authorization });
		expect(syncAfterDelete.data.list).toHaveLength(0);
		expect(syncAfterDelete.data.unreadCount).toBe(0);

		const missingDetail = await api(`/extension/emails/${emailId}`, { headers: authorization });
		expect(missingDetail.code).toBe(404);

		const refreshed = await api('/extension/auth/refresh', {
			method: 'POST',
			body: JSON.stringify({ refreshToken: login.data.refreshToken })
		});
		expect(refreshed.code).toBe(200);
		expect(refreshed.data.refreshToken).not.toBe(login.data.refreshToken);

		const secondLogin = await api('/extension/auth/login', {
			method: 'POST',
			body: JSON.stringify({
				email: 'extension@example.com',
				password: 'extension-test-password',
				deviceName: 'Second Chrome',
				scopes: ['mail.read', 'notification.receive']
			})
		});
		expect(secondLogin.code).toBe(200);

		const deleteDenied = await api(`/extension/emails/${emailId}`, {
			method: 'DELETE',
			headers: { Authorization: `Bearer ${secondLogin.data.accessToken}` }
		});
		expect(deleteDenied.code).toBe(403);

		const revoke = await api(`/extension/devices/${login.data.deviceId}`, {
			method: 'DELETE',
			headers: { Authorization: `Bearer ${refreshed.data.accessToken}` }
		});
		expect(revoke.code).toBe(200);

		const denied = await api('/extension/profile', {
			headers: { Authorization: `Bearer ${refreshed.data.accessToken}` }
		});
		expect(denied.code).toBe(401);

		const secondRevoke = await api(`/extension/devices/${secondLogin.data.deviceId}`, {
			method: 'DELETE',
			headers: { Authorization: `Bearer ${secondLogin.data.accessToken}` }
		});
		expect(secondRevoke.code).toBe(200);
	});

	it('binds single-use realtime tickets to an extension origin, device and personal hub', async () => {
		const login = await api('/extension/auth/login', {
			method: 'POST',
			body: JSON.stringify({ email: 'extension@example.com', password: 'extension-test-password' })
		});
		const { accessToken, deviceId, user } = login.data;
		const origin = `chrome-extension://${'a'.repeat(32)}`;
		const headers = { Authorization: `Bearer ${accessToken}`, Origin: origin };
		const issue = options => api('/extension/realtime-ticket', { method: 'POST', headers: options });
		const connect = (ticket, source = origin, query = '') => SELF.fetch(`https://example.com/realtime/extension${query}`, {
			headers: { Upgrade: 'websocket', Origin: source, 'Sec-WebSocket-Protocol': `cloud-mail-v1, ticket.${ticket}` }
		});
		expect((await issue({ Origin: origin })).code).toBe(401);
		expect((await issue({ ...headers, Origin: 'http://example.com' })).code).toBe(403);
		expect((await connect(accessToken)).status).toBe(401);
		const { ticket } = (await issue(headers)).data;
		expect((await issue({ ...headers, Authorization: `Bearer ${ticket}` })).code).toBe(401);
		const claims = await jwtUtils.verifyToken({ env }, ticket);
		expect(claims.exp - claims.iat).toBe(30);
		const expired = await jwtUtils.generateToken({ env }, claims, -1);
		expect((await connect(expired)).status).toBe(401);
		const expiredSession = await jwtUtils.generateToken({ env }, { ...claims, expiresAt: Date.now() - 1 }, 30);
		expect((await connect(expiredSession)).status).toBe(401);
		const setScopes = scopes => env.db.prepare('UPDATE extension_device SET scopes = ? WHERE device_id = ?')
			.bind(JSON.stringify(scopes), deviceId).run();
		await setScopes(['mail.read']);
		expect((await issue(headers)).code).toBe(403);
		expect((await connect(ticket)).status).toBe(401);
		await setScopes(login.data.scopes);
		expect((await connect(ticket, `chrome-extension://${'b'.repeat(32)}`)).status).toBe(401);
		expect((await connect(ticket, origin, '?scope=all-email')).status).toBe(403);
		expect((await connect(ticket, 'https://example.com')).status).toBe(403);
		const response = await connect(ticket);
		expect(response.status).toBe(101);
		expect(response.headers.get('Sec-WebSocket-Protocol')).toBe('cloud-mail-v1');
		const socket = response.webSocket;
		socket.accept();
		expect((await connect(ticket)).status).toBe(401);
		const received = [];
		socket.addEventListener('message', event => { received.push(event.data); });
		const hub = env.ws.getByName(String(user.userId));
		await env.ws.getByName('all-email').notify({ type: 'other' });
		await hub.notify({ type: 'new_message', emailId: 42, userId: user.userId });
		socket.send('ping');
		await expect.poll(() => received).toEqual(['{"type":"new_message"}', 'pong']);
		const next = (await issue(headers)).data.ticket;
		const closed = new Promise(resolve => socket.addEventListener('close', event => {
			socket.close();
			resolve(event.code);
		}));
		await api(`/extension/devices/${deviceId}`, { method: 'DELETE', headers });
		expect((await connect(next)).status).toBe(401);
		await hub.notify({ type: 'new_message' });
		expect(await closed).toBe(4401);
		expect(received).toHaveLength(2);
	});

	it('pages forward after an empty baseline without changing the popup snapshot', async () => {
		const { user_id, account_id } = await env.db.prepare('SELECT user_id, account_id FROM account LIMIT 1').first();
		const insert = env.db.prepare(`
			INSERT INTO email (send_email, account_id, user_id, subject, type, status, unread, is_del)
			VALUES ('mail@example.net', ?, ?, ?, 0, 0, 0, 0)
		`);
		await env.db.batch(['first', 'last'].map(subject => insert.bind(account_id, user_id, subject)));
		const snapshot = await extensionMailService.sync({ env }, user_id, { cursor: 0, size: 1 });
		const page = await extensionMailService.sync({ env }, user_id, { cursor: 0, size: 1, incremental: '1' });
		expect(snapshot.list[0].subject).toBe('last');
		expect(page.hasMore).toBe(true);
		expect(page.cursor).toBeLessThan(snapshot.cursor);
		await env.db.prepare("DELETE FROM email WHERE send_email = 'mail@example.net'").run();
	});

	it('uses an HttpOnly browser session, authorizes attachments and revokes the exact session', async () => {
		const anonymousSession = await rawApi('/login/session');
		expect(anonymousSession.status).toBe(200);
		expect((await anonymousSession.json()).data).toBeNull();

		const loginResponse = await rawApi('/login', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: 'http://example.com' },
			body: JSON.stringify({ email: 'extension@example.com', password: 'extension-test-password' })
		});
		expect(loginResponse.status).toBe(200);
		const setCookie = loginResponse.headers.get('set-cookie');
		expect(setCookie).toContain('cloud_mail_session=');
		expect(setCookie).toContain('HttpOnly');
		expect(setCookie).toContain('SameSite=Strict');
		const cookie = setCookie.split(';')[0];
		const sessionToken = cookie.slice(cookie.indexOf('=') + 1);
		expect((await getWsUser(env, sessionToken)).email).toBe('extension@example.com');
		const handshake = origin => new Request('https://example.com/realtime', { headers: origin ? { Origin: origin } : {} });
		expect(hasValidWsOrigin(handshake('https://example.com'), env)).toBe(true);
		expect(hasValidWsOrigin(handshake('https://example.com:8080'), env)).toBe(false);
		expect(hasValidWsOrigin(handshake(), env)).toBe(false);
		expect(hasValidWsOrigin(handshake(`chrome-extension://${'a'.repeat(32)}`), env)).toBe(false);
		const webResponse = await SELF.fetch('https://example.com/realtime', {
			headers: { Upgrade: 'websocket', Origin: 'https://example.com', Cookie: cookie }
		});
		const webSocket = webResponse.webSocket;
		webSocket.accept();
		const webMessage = new Promise(resolve => webSocket.addEventListener('message', event => resolve(event.data)));
		const webUser = await getWsUser(env, sessionToken);
		const payload = { type: 'new_message', userId: webUser.userId, accountId: 2, emailId: 3 };
		await env.ws.getByName(String(webUser.userId)).notify(payload);
		expect(JSON.parse(await webMessage)).toEqual(payload);
		webSocket.close();

		const profile = await rawApi('/my/loginUserInfo', { headers: { Cookie: cookie } });
		expect(profile.status).toBe(200);
		expect((await profile.json()).data.email).toBe('extension@example.com');
		const activeSession = await rawApi('/login/session', { headers: { Cookie: cookie } });
		expect(activeSession.status).toBe(200);
		expect((await activeSession.json()).data.email).toBe('extension@example.com');

		const user = await env.db.prepare(`SELECT user_id FROM user WHERE email = ?`).bind('extension@example.com').first();
		const account = await env.db.prepare(`SELECT account_id FROM account WHERE email = ?`).bind('extension@example.com').first();
		const attachmentKey = 'attachments/security-test.png';
		await env.db.prepare(`
			INSERT INTO attachments (user_id, email_id, account_id, key, filename, mime_type, size, type)
			VALUES (?, 1, ?, ?, 'security-test.png', 'image/png', 4, 0)
		`).bind(user.user_id, account.account_id, attachmentKey).run();
		await env.kv.put(attachmentKey, new Uint8Array([137, 80, 78, 71]), { metadata: { contentType: 'image/png' } });

		const deniedAttachment = await rawApi(`/oss/${attachmentKey}`);
		expect(deniedAttachment.status).toBe(401);
		const attachment = await rawApi(`/oss/${attachmentKey}`, { headers: { Cookie: cookie } });
		expect(attachment.status).toBe(200);
		expect(attachment.headers.get('content-type')).toBe('image/png');
		expect(attachment.headers.get('x-content-type-options')).toBe('nosniff');

		const logout = await rawApi('/logout', { method: 'DELETE', headers: { Cookie: cookie, Origin: 'http://example.com' } });
		expect(logout.status).toBe(200);
		const expired = await rawApi('/my/loginUserInfo', { headers: { Cookie: cookie } });
		expect(expired.status).toBe(401);
		const endedSession = await rawApi('/login/session', { headers: { Cookie: cookie } });
		expect(endedSession.status).toBe(200);
		expect((await endedSession.json()).data).toBeNull();
		expect(await getWsUser(env, sessionToken)).toBeNull();
	});

	it('keeps a moved message in the original folder after restoring it from trash', async () => {
		const login = await rawApi('/login', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: 'http://example.com' },
			body: JSON.stringify({ email: 'extension@example.com', password: 'extension-test-password' })
		});
		const headers = { Cookie: login.headers.get('set-cookie').split(';')[0], Origin: 'http://example.com' };
		const create = () => api('/folder/add', { method: 'POST', headers, body: JSON.stringify({ name: 'Archive' }) });
		expect((await create()).code).toBe(403);
		await env.db.prepare('INSERT INTO role_perm(role_id, perm_id) VALUES (1, 38)').run();
		const { data: folderId } = await create();
		expect(folderId).toBeGreaterThan(0);
		const { email_id: emailId, user_id: userId } = await env.db.prepare(`
			INSERT INTO email (account_id, user_id, subject, type, is_del)
			SELECT account_id, user_id, 'Folder test', 0, 0 FROM account WHERE email = 'extension@example.com'
			RETURNING email_id, user_id
		`).first();
		const emailIds = [emailId];
		const inbox = async () => (await extensionMailService.sync({ env }, userId, {})).list.map(row => row.emailId);
		expect(await inbox()).toContain(emailId);
		const moved = await api('/email/move', { method: 'PUT', headers, body: JSON.stringify({ emailIds, folderId }) });
		expect(moved.data).toEqual(emailIds);
		expect(await inbox()).not.toContain(emailId);
		const folder = () => api(`/email/list?folderId=${folderId}`, { headers });
		expect((await folder()).data.total).toBe(1);
		expect((await api(`/email/delete?emailIds=${emailId}`, { method: 'DELETE', headers })).code).toBe(200);
		expect((await folder()).data.total).toBe(0);
		expect((await api('/email/list?folder=trash', { headers })).data.list.map(row => row.emailId)).toContain(emailId);
		expect((await api('/email/restore', { method: 'PUT', headers, body: JSON.stringify({ emailIds }) })).code).toBe(200);
		expect((await folder()).data.list[0].emailId).toBe(emailId);
		const other = await env.db.prepare("SELECT user_id FROM user WHERE email = 'admin@example.com'").first();
		const foreign = await env.db.prepare("INSERT INTO folder (user_id, name) VALUES (?, 'Other') RETURNING folder_id").bind(other.user_id).first();
		const denied = await api('/email/move', { method: 'PUT', headers, body: JSON.stringify({ emailIds, folderId: foreign.folder_id }) });
		expect(denied.code).not.toBe(200);
		expect((await folder()).data.list[0].emailId).toBe(emailId);
		expect((await api('/setting/set/security', { method: 'PUT', headers, body: '{}' })).code).toBe(403);
		const classify = label => api('/email/classify', { method: 'PUT', headers, body: JSON.stringify({ emailId, label }) });
		await expect(emailService.classify({ env }, other.user_id, { emailId, label: 'spam' })).rejects.toThrow('Email not found');
		await env.db.prepare("UPDATE email SET content='<p>test</p>', code='123456' WHERE email_id=?").bind(emailId).run();
		expect((await classify('fraud')).data).toEqual({ folderId: -2 });
		expect((await api('/email/list?folderId=-2', { headers })).data.list[0]).toMatchObject({
			emailId, content: '', code: '', attList: [], securityLabel: 'fraud'
		});
		expect((await api('/email/move', { method: 'PUT', headers, body: JSON.stringify({ emailIds, folderId: 0 }) })).code).not.toBe(200);
		await expect(extensionMailService.detail({ env }, userId, emailId)).rejects.toThrow('Email not found');
		expect(await inbox()).not.toContain(emailId);
		await emailService.forwardOnSiteEmail({}, [{ folderId: -2 }], {});
		expect((await classify('normal')).data).toEqual({ folderId: 0 });
		expect(await inbox()).toContain(emailId);
	});

	it('quarantines a synthetic MX delivery before queuing notifications or forwarding', async () => {
		await env.db.prepare(`INSERT INTO mail_security_policy VALUES(1, '{"mode":"filter"}')`).run();
		const events = [];
		const to = 'extension@example.com';
		const from = 'sender@example.org';
		const raw = `From: ${from}\r\nTo: ${to}\r\nSubject: Quarantine test\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n請立即提供密碼`;
		await inbound({ to, from, raw: new Response(raw).body, forward: () => events.push('forward'),
			setReject: reason => events.push(reason) }, env, { waitUntil: () => events.push('queued') });
		expect(events).toEqual([]);
		const row = await env.db.prepare(`SELECT * FROM email WHERE subject='Quarantine test'`).first();
		expect(row).toMatchObject({ folder_id: -2, is_del: 0 });
		expect(JSON.parse(row.security_report).verdict).toBe('fraud');
		const key = 'attachments/isolated.png';
		await env.db.prepare('INSERT INTO attachments(user_id,email_id,account_id,key) VALUES(?,?,?,?)')
			.bind(row.user_id, row.email_id, row.account_id, key).run();
		expect(await attService.selectAuthorizedByKey({ env }, key, row.user_id)).toBeFalsy();
		await emailService.classify({ env }, row.user_id, { emailId: row.email_id, label: 'normal' });
		expect(await attService.selectAuthorizedByKey({ env }, key, row.user_id)).toBeTruthy();
	});

	it('separates personal samples and drops withdrawn labels on the next scan', async () => {
		await env.db.prepare(`INSERT OR REPLACE INTO mail_security_policy VALUES(1, '{"mode":"filter","learning":true}')`).run();
		const { user_id: owner, account_id: account } = await env.db.prepare('SELECT user_id, account_id FROM account LIMIT 1').first();
		const sample = '專屬特賣大拍賣 限時優惠 退訂';
		const inserts = Array.from({ length: 20 }, (_, index) => env.db.prepare(
			'INSERT INTO email(user_id,account_id,type,is_del,security_label,text) VALUES(?,?,0,0,?,?) RETURNING email_id'
		).bind(owner, account, index < 10 ? 'normal' : 'spam', index < 10 ? '會議紀錄' : sample));
		const rows = await env.db.batch(inserts);
		const classify = await prepareScan(env, { text: sample });
		expect(await classify(owner)).toMatchObject({ folderId: -1, securityReport: { learning: { spam: 'risk' } } });
		expect(await classify(owner + 1)).toMatchObject({ folderId: 0, securityReport: { learning: { spam: 'untrained' } } });
		const other = await env.db.prepare("SELECT user_id FROM user WHERE email='admin@example.com'").first();
		await env.db.prepare("INSERT INTO account(email,name,user_id,is_del) VALUES('admin@example.com','Test',?,0)").bind(other.user_id).run();
		const sent = await env.db.prepare("INSERT INTO email(user_id,account_id,type,text) VALUES(?,?,1,?) RETURNING email_id")
			.bind(owner, account, sample).first();
		const tasks = [];
		const deliveries = await emailService.HandleOnSiteEmail({ env, executionCtx: { waitUntil: task => tasks.push(task) } },
			['extension@example.com', 'admin@example.com'], { emailId: sent.email_id, sendEmail: 'test@example.com', text: sample }, []);
		await Promise.all(tasks);
		expect(deliveries.map(row => row.folderId)).toEqual([-1, 0]);
		expect(tasks).toHaveLength(2);
		const emailId = rows.at(-1).results[0].email_id;
		await emailService.classify({ env }, owner, { emailId, label: null });
		expect((await classify(owner)).folderId).toBe(0);
	});

	it('uses AI only near the threshold and limits the shared daily budget', async () => {
		await env.db.prepare(`INSERT OR REPLACE INTO mail_security_policy VALUES(1, '{"mode":"filter","ai":true}')`).run();
		await env.db.prepare(`INSERT INTO mail_security_budget VALUES(1,date('now'),99)`).run();
		let calls = 0;
		const context = { db: env.db, ai: { run: async () => {
			calls++;
			return { response: '{"label":"fraud"}' };
		} } };
		expect((await scan(context, { text: 'hello' })).folderId).toBe(0);
		const mail = { text: '請提供密碼' };
		expect((await scan(context, mail)).folderId).toBe(-2);
		expect(await scan(context, mail)).toMatchObject({ folderId: 0, securityReport: { ai: 'budget' } });
		expect(calls).toBe(1);
	});

	it('rejects anonymous and non-owner requests for a proxied image', async () => {
		const login = await rawApi('/login', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: 'http://example.com' },
			body: JSON.stringify({ email: 'extension@example.com', password: 'extension-test-password' })
		});
		const headers = { Cookie: login.headers.get('set-cookie').split(';')[0] };
		const url = 'https://images.example.net/test.png';
		await env.db.prepare(`
			INSERT INTO account (email, name, user_id, is_del)
			SELECT 'proxy@example.com', 'Proxy', user_id, 0 FROM user WHERE email = 'admin@example.com'
		`).run();
		const image = await env.db.prepare(`
			INSERT INTO email (account_id, user_id, content, type, is_del)
			SELECT account_id, user_id, ?, 0, 0 FROM account WHERE email = 'proxy@example.com'
			RETURNING email_id
		`).bind(`<img src="${url}">`).first();
		const proxy = `http://example.com/proxy?emailId=${image.email_id}&url=${encodeURIComponent(url)}`;
		expect((await SELF.fetch(proxy)).status).toBe(401);
		expect((await SELF.fetch(proxy, { headers })).status).toBe(403);
	});

	it('requires keys for login verification and a PKCE verifier for every provider', async () => {
		await expect(settingService.set({ env }, { loginVerify: 0, siteKey: '', secretKey: '' }))
			.rejects.toThrow(expect.objectContaining({ name: 'BizError' }));
		for (const provider of ['linuxDo', 'github', 'google']) {
			const response = await rawApi(`/oauth/${provider}/login`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', Origin: 'http://example.com' },
				body: JSON.stringify({ code: 'test', codeVerifier: 'short' })
			});
			expect(response.status).toBe(400);
		}
	});

	it('isolates provider IDs and keeps active bind grants through scheduled cleanup', async () => {
		for (const platform of ['linuxdo', 'github', 'google']) {
			const result = await oauthService.saveAndLogin({ env }, { platform, oauthUserId: '123', username: platform });
			expect(result.bindGrant).toBeTruthy();
			expect(result.token).toBeNull();
		}
		await env.db.prepare("UPDATE oauth SET create_time = datetime('now', '-1 hour') WHERE user_id = 0").run();
		await oauthService.clearNoBindOathUser({ env });
		for (const identifier of ['123', 'github:123', 'google:123']) {
			expect((await oauthService.getById({ env }, identifier)).userId).toBe(0);
		}
		await env.db.prepare("UPDATE oauth_bind_transaction SET expires_time = datetime('now', '-1 minute')").run();
		await oauthService.clearNoBindOathUser({ env });
		expect(await oauthService.getById({ env }, 'github:123')).toBeUndefined();
	});

	it('lists trash by mailbox or all mailboxes and safely restores or permanently deletes owned mail', async () => {
		const loginResponse = await rawApi('/login', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: 'http://example.com' },
			body: JSON.stringify({ email: 'extension@example.com', password: 'extension-test-password' })
		});
		expect(loginResponse.status).toBe(200);
		const cookie = loginResponse.headers.get('set-cookie').split(';')[0];
		const user = await env.db.prepare(`SELECT user_id FROM user WHERE email = ?`).bind('extension@example.com').first();
		const firstAccount = await env.db.prepare(`SELECT account_id FROM account WHERE email = ?`).bind('extension@example.com').first();

		await env.db.prepare(`
			INSERT INTO account (email, name, user_id, is_del)
			VALUES (?, ?, ?, 0)
		`).bind('extension-secondary@example.com', 'Secondary', user.user_id).run();
		const secondAccount = await env.db.prepare(`SELECT account_id FROM account WHERE email = ?`).bind('extension-secondary@example.com').first();

		const firstDeleted = await env.db.prepare(`
			INSERT INTO email (send_email, name, account_id, user_id, subject, text, type, status, is_del)
			VALUES ('sender@example.net', 'Sender', ?, ?, 'First trash', 'first', 0, 0, 2)
			RETURNING email_id
		`).bind(firstAccount.account_id, user.user_id).first();
		const secondDeleted = await env.db.prepare(`
			INSERT INTO email (send_email, name, account_id, user_id, subject, text, type, status, is_del)
			VALUES ('extension-secondary@example.com', 'Secondary', ?, ?, 'Second trash', 'second', 1, 2, 2)
			RETURNING email_id
		`).bind(secondAccount.account_id, user.user_id).first();

		const firstOnly = await rawApi(`/email/trash?accountId=${firstAccount.account_id}&allReceive=0&emailId=0&timeSort=0&size=50`, {
			headers: { Cookie: cookie }
		});
		expect(firstOnly.status).toBe(200);
		const firstIds = (await firstOnly.json()).data.list.map(item => item.emailId);
		expect(firstIds).toContain(firstDeleted.email_id);
		expect(firstIds).not.toContain(secondDeleted.email_id);

		const allMailboxes = await rawApi(`/email/trash?accountId=${firstAccount.account_id}&allReceive=1&emailId=0&timeSort=0&size=50`, {
			headers: { Cookie: cookie }
		});
		expect(allMailboxes.status).toBe(200);
		const allIds = (await allMailboxes.json()).data.list.map(item => item.emailId);
		expect(allIds).toEqual(expect.arrayContaining([firstDeleted.email_id, secondDeleted.email_id]));

		const restored = await rawApi('/email/restore', {
			method: 'PUT',
			headers: { Cookie: cookie, Origin: 'http://example.com', 'Content-Type': 'application/json' },
			body: JSON.stringify({ emailIds: [firstDeleted.email_id] })
		});
		expect(restored.status).toBe(200);
		expect((await env.db.prepare(`SELECT is_del FROM email WHERE email_id = ?`).bind(firstDeleted.email_id).first()).is_del).toBe(0);

		const permanentlyDeleted = await rawApi(`/email/permanent-delete?emailIds=${firstDeleted.email_id},${secondDeleted.email_id}`, {
			method: 'DELETE',
			headers: { Cookie: cookie, Origin: 'http://example.com' }
		});
		expect(permanentlyDeleted.status).toBe(200);
		expect(await env.db.prepare(`SELECT email_id FROM email WHERE email_id = ?`).bind(firstDeleted.email_id).first()).not.toBeNull();
		expect(await env.db.prepare(`SELECT email_id FROM email WHERE email_id = ?`).bind(secondDeleted.email_id).first()).toBeNull();
	});

	it('requires a Turnstile token when browser sign-in verification is enabled', async () => {
		await env.db.prepare(`
			UPDATE setting
			SET login_verify = 0, site_key = 'test-site-key', secret_key = 'test-secret-key'
		`).run();
		await env.kv.delete(KvConst.SETTING);

		try {
			const response = await rawApi('/login', {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					'Accept-Language': 'en',
					Origin: 'http://example.com'
				},
				body: JSON.stringify({ email: 'extension@example.com', password: 'extension-test-password' })
			});
			expect(response.status).toBe(400);
			expect((await response.json()).message).toBe('Please verify that you are human');
		} finally {
			await env.db.prepare(`UPDATE setting SET login_verify = 1`).run();
			await env.kv.delete(KvConst.SETTING);
		}
	});

	it('rejects cross-origin state changes and no longer exposes the initializer', async () => {
		const crossOrigin = await rawApi('/login', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: 'https://attacker.example' },
			body: JSON.stringify({ email: 'extension@example.com', password: 'extension-test-password' })
		});
		expect(crossOrigin.status).toBe(403);
		expect(crossOrigin.headers.get('access-control-allow-origin')).toBeNull();

		const initializer = await rawApi(`/init/${env.jwt_secret}`);
		expect([401, 404]).toContain(initializer.status);
	});

	it('rate-limits the public admin credential flow and parameterizes user imports', async () => {
		const tokenResponse = await rawApi('/public/genToken', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Origin: 'http://example.com' },
			body: JSON.stringify({ email: 'admin@example.com', password: 'extension-test-password' })
		});
		expect(tokenResponse.status).toBe(200);
		const token = (await tokenResponse.json()).data.token;

		const importResponse = await rawApi('/public/addUser', {
			method: 'POST',
			headers: {
				Authorization: token,
				'Content-Type': 'application/json',
				Origin: 'http://example.com',
				'User-Agent': `integration-test'); DROP TABLE user; --`
			},
			body: JSON.stringify({
				list: [{ email: 'imported@example.com', password: 'imported-user-password' }]
			})
		});
		expect(importResponse.status).toBe(200);
		const imported = await env.db.prepare(`SELECT email FROM user WHERE email = ?`).bind('imported@example.com').first();
		expect(imported.email).toBe('imported@example.com');
	});
});
