import BizError from '../error/biz-error';
import jwtUtils from '../utils/jwt-utils';
import { EXTENSION_SCOPES } from '../utils/extension-utils';
import { isDel, userConst } from '../const/entity-const';

const PROTOCOL = 'cloud-mail-v1';
const AUDIENCE = 'cloud-mail-extension-realtime';
const EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;

export async function issueExtensionTicket(context, auth) {
	const origin = context.req.header('Origin');
	if (!context.env.ws) throw new BizError('WebSocket unavailable', 503);
	if (!EXTENSION_ORIGIN.test(origin) || !auth.scopes.includes(EXTENSION_SCOPES.READ)) {
		throw new BizError('Realtime access denied', 403);
	}
	const ticket = await jwtUtils.generateToken(context, {
		aud: AUDIENCE, origin, jti: crypto.randomUUID(),
		deviceId: auth.deviceId, userId: auth.userId, expiresAt: auth.expiresAt
	}, 30);
	return { ticket };
}

export async function activeExtensionDevice(env, session) {
	const row = await env.db.prepare(`
		SELECT d.scopes, d.expires_time FROM extension_device d
		JOIN user u ON u.user_id = d.user_id
		WHERE d.device_id = ? AND d.user_id = ? AND d.revoked = 0
			AND u.status = ? AND u.is_del = ?
	`).bind(session.deviceId, session.userId, userConst.status.NORMAL, isDel.NORMAL).first();
	const scopes = JSON.parse(row?.scopes || '[]');
	return Date.parse(row?.expires_time) > Date.now() && session.expiresAt > Date.now()
		&& scopes.includes(EXTENSION_SCOPES.NOTIFY) && scopes.includes(EXTENSION_SCOPES.READ);
}

export async function handleExtensionUpgrade(request, env) {
	if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
		return new Response('Expected WebSocket upgrade', { status: 426 });
	}
	if (!env.ws) return new Response('WebSocket unavailable', { status: 503 });
	const origin = request.headers.get('Origin');
	const protocols = request.headers.get('Sec-WebSocket-Protocol')?.split(',').map(value => value.trim()) || [];
	if (!EXTENSION_ORIGIN.test(origin) || new URL(request.url).search ||
		protocols.length !== 2 || protocols[0] !== PROTOCOL || !protocols[1].startsWith('ticket.')) {
		return new Response('Forbidden', { status: 403 });
	}
	const claims = await jwtUtils.verifyToken({ env }, protocols[1].slice(7));
	if (claims?.aud !== AUDIENCE || claims.origin !== origin || !claims.jti ||
		!(claims.exp * 1000 > Date.now()) || !await activeExtensionDevice(env, claims)) {
		return new Response('Unauthorized', { status: 401 });
	}
	const { userId, deviceId, expiresAt, jti, exp } = claims;
	return env.ws.getByName(String(userId)).fetch('https://mail-ws/extension', {
		headers: {
			Upgrade: 'websocket', 'Sec-WebSocket-Protocol': PROTOCOL,
			'X-Extension-Session': JSON.stringify({ userId, deviceId, expiresAt, jti, exp })
		}
	});
}
