import app from '../hono/hono';
import result from '../model/result';
import settingService from '../service/setting-service';
import userContext from "../security/user-context";
import { readJsonBody } from '../utils/email-input-utils';
import { getPolicy, validPolicy } from '../mail-security/scan';
import { feedStatus } from '../mail-security/feeds';
import BizError from '../error/biz-error';

app.get('/setting/query/security', async c => {
	const config = await getPolicy(c.env);
	const feeds = {};
	for (const source of ['tw165', 'phishDestroy']) {
		feeds[source] = await feedStatus(c.env.kv, source).catch(() => null);
	}
	const { results } = await c.env.db.prepare(`SELECT json_extract(security_report, '$.verdict') verdict,
		count(*) total FROM (SELECT security_report FROM email WHERE type = 0 ORDER BY email_id DESC LIMIT 500)
		WHERE security_report IS NOT NULL GROUP BY verdict`).all();
	return c.json(result.ok({ config, feeds, stats: results }));
});

app.put('/setting/set/security', async c => {
	const config = await readJsonBody(c, 4096);
	if (!validPolicy(config)) throw new BizError('Invalid mail security policy', 400);
	await c.env.db.prepare('INSERT OR REPLACE INTO mail_security_policy (id, config) VALUES (1, ?)')
		.bind(JSON.stringify(config)).run();
	return c.json(result.ok());
});

app.put('/setting/set', async (c) => {
	await settingService.set(c, await readJsonBody(c, 256 * 1024));
	return c.json(result.ok());
});

app.get('/setting/query', async (c) => {
	const setting = await settingService.get(c);
	return c.json(result.ok(setting));
});

app.get('/setting/websiteConfig', async (c) => {
	const setting = await settingService.websiteConfig(c);
	return c.json(result.ok(setting));
})

app.put('/setting/setBackground', async (c) => {
	const key = await settingService.setBackground(c, await readJsonBody(c, 10 * 1024 * 1024));
	return c.json(result.ok(key));
});

app.delete('/setting/deleteBackground', async (c) => {
	await settingService.deleteBackground(c);
	return c.json(result.ok());
});

app.put('/setting/setBlacklist', async (c) => {
	const setting = await settingService.setBlacklist(c, await readJsonBody(c, 256 * 1024));
	return c.json(result.ok(setting));
})
