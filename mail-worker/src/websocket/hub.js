import { DurableObject } from 'cloudflare:workers';
import { activeExtensionDevice } from './extension';

// 每个用户一个实例（按 userId 命名），全部邮件共用 ALL_EMAIL_HUB。
// 使用 Hibernation WebSocket：空闲可休眠，连接仍保持。
export class MailHub extends DurableObject {

	// 接受浏览器的 WebSocket 升级，接入当前 hub。
	async fetch(request) {
		if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
			return new Response('Expected WebSocket upgrade', { status: 426 });
		}

		const extension = new URL(request.url).pathname === '/extension';
		const headers = new Headers();
		let session;
		if (extension) {
			const { userId, deviceId, expiresAt, jti, exp } = JSON.parse(request.headers.get('X-Extension-Session'));
			const now = Math.floor(Date.now() / 1000);
			const sql = this.ctx.storage.sql;
			sql.exec('CREATE TABLE IF NOT EXISTS used_tickets (id TEXT PRIMARY KEY, exp INTEGER NOT NULL)');
			sql.exec('DELETE FROM used_tickets WHERE exp <= ?', now);
			if (exp <= now || expiresAt <= Date.now() ||
				!sql.exec('INSERT OR IGNORE INTO used_tickets VALUES (?, ?)', jti, exp).rowsWritten) {
				return new Response('Invalid ticket', { status: 401 });
			}
			session = { userId, deviceId, expiresAt };
			headers.set('Sec-WebSocket-Protocol', 'cloud-mail-v1');
		}
		const pair = new WebSocketPair();
		this.ctx.acceptWebSocket(pair[1]);
		if (extension) pair[1].serializeAttachment(session);
		return new Response(null, { status: 101, webSocket: pair[0], headers });
	}

	// 向本 hub 上所有连接推送新邮件摘要。出站消息不计请求。
	async notify(payload) {
		const message = JSON.stringify(payload);
		await Promise.all(this.ctx.getWebSockets().map(async socket => {
			try {
				const session = socket.deserializeAttachment();
				if (session && !await activeExtensionDevice(this.env, session)) {
					socket.close(4401, 'Device expired');
					return;
				}
				socket.send(session ? '{"type":"new_message"}' : message);
			} catch {
				socket.close(1011, 'Delivery failed');
			}
		}));
	}

	// 处理客户端心跳：ping / { type: 'ping' } 回 pong，避免中间代理掐线。
	async webSocketMessage(socket, message) {
		const session = socket.deserializeAttachment();
		if (session && session.expiresAt <= Date.now()) {
			socket.close(4401, 'Device expired');
			return;
		}
		if (message === 'ping') {
			socket.send('pong');
			return;
		}
		if (typeof message !== 'string') {
			return;
		}
		try {
			const parsed = JSON.parse(message);
			if (parsed?.type === 'ping') {
				socket.send('pong');
			}
		} catch {
			// ignore malformed client frames
		}
	}

	// 客户端断开时关闭服务端套接字，便于对象休眠。
	async webSocketClose(socket) {
		socket.close();
	}
}
