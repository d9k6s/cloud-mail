import app from './hono/webs';
import { email } from './email/email';
import { refreshThreats } from './mail-security/scan';
import userService from './service/user-service';
import verifyRecordService from './service/verify-record-service';
import emailService from './service/email-service';
import r2Service from './service/r2-service';
import oauthService from './service/oauth-service';
import analysisService from './service/analysis-service';
import authRateLimitService from './service/auth-rate-limit-service';
import resendService from './service/resend-service';
import { buildContentSecurityPolicy, createContentSecurityPolicyNonce } from './security/content-security-policy';
import { handleWsUpgrade } from './websocket/connect';
import { handleExtensionUpgrade } from './websocket/extension';
export { MailHub } from './websocket/hub';
export default {
	 async fetch(req, env, ctx) {

		const url = new URL(req.url)

		if (url.pathname === '/realtime/extension') {
			return handleExtensionUpgrade(req, env);
		}

		// WebSocket：浏览器连 /realtime，转到 MailHub Durable Object
		if (url.pathname === '/realtime') {
			return handleWsUpgrade(req, env);
		}

		// 邮件图片代理：验证邮件正文包含目标 URL 后，由 Worker 代拉图片。
		if (url.pathname === '/proxy') {
			return app.fetch(req, env, ctx);
		}

		if (url.pathname.startsWith('/api/')) {
			url.pathname = url.pathname.replace('/api', '')
			req = new Request(url.toString(), req)
			return app.fetch(req, env, ctx);
		}

		 if (url.pathname.startsWith('/static/')) {
			 return await r2Service.toObjResp({ env }, url.pathname.substring(1)) || new Response('Not Found', { status: 404 });
		 }

		const assetResponse = await env.assets.fetch(req);
		const response = new Response(assetResponse.body, assetResponse);
		const nonce = createContentSecurityPolicyNonce();
		response.headers.set('Content-Security-Policy', buildContentSecurityPolicy(nonce));
		response.headers.set('X-Content-Type-Options', 'nosniff');
		response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
		response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
		return response;
	},
	email: email,
	async scheduled(c, env, ctx) {
		if (c.cron === '*/30 * * * *') {
			await analysisService.refreshEchartsCache({ env })
			return;
		}

		ctx.waitUntil(refreshThreats(env, c.scheduledTime).catch(() => console.warn('Threat feed refresh failed')));
		await verifyRecordService.clearRecord({ env })
		await userService.resetDaySendCount({ env })
		await emailService.completeReceiveAll({ env })
		await emailService.autoClean({ env })
		await authRateLimitService.cleanup({ env })
		await resendService.cleanup({ env })
		await analysisService.refreshEchartsCache({ env })
		await oauthService.clearNoBindOathUser({ env })
	},
};
