import BizError from "../error/biz-error";
import orm from "../entity/orm";
import {oauth} from "../entity/oauth";
import { eq, inArray } from 'drizzle-orm';
import userService from "./user-service";
import loginService from "./login-service";
import settingService from './setting-service';
import cryptoUtils from "../utils/crypto-utils";
import {t} from '../i18n/i18n.js';
import { randomBase64Url, sha256Base64Url } from '../utils/extension-utils';

const oauthService = {

	async bindUser(c, params) {

		const { email, bindGrant, code } = params;
		if (!bindGrant) throw new BizError(t('oauthGrantInvalid'), 401);
		const grantHash = await sha256Base64Url(bindGrant);
		const transaction = await c.env.db.prepare(`
			UPDATE oauth_bind_transaction
			SET used = 1
			WHERE grant_hash = ? AND used = 0 AND expires_time > CURRENT_TIMESTAMP
			RETURNING oauth_user_id
		`).bind(grantHash).first();
		if (!transaction) throw new BizError(t('oauthGrantInvalid'), 401);

		const oauthRow = await this.getById(c, transaction.oauth_user_id);
		if (!oauthRow) throw new BizError(t('oauthGrantInvalid'), 401);

		let userRow = await userService.selectByIdIncludeDel(c, oauthRow.userId);

		if (userRow) {
			throw new BizError(t('oauthAlreadyBound'))
		}

		await loginService.register(c, { email, password: cryptoUtils.genRandomPwd(), code }, true);

		userRow = await userService.selectByEmail(c, email);

		await orm(c).update(oauth).set({ userId: userRow.userId }).where(eq(oauth.oauthUserId, transaction.oauth_user_id)).run();
		const jwtToken = await loginService.login(c, { email, password: null }, true);

		return { userInfo: this.publicUser(oauthRow), token: jwtToken}
	},

	loginParams(c, params) {
		const code = String(params?.code || '');
		const codeVerifier = String(params?.codeVerifier || '');
		if (!code || !/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier)) throw new BizError(t('oauthGrantInvalid'), 400);
		return { code, codeVerifier, redirectUri: new URL('/login', c.req.url).href };
	},

	async linuxDoLogin(c, params) {
		const { code, codeVerifier, redirectUri } = this.loginParams(c, params);

		const setting = await settingService.query(c);
		this.assertEnabled(setting, 'linuxdoSwitch');

		const reqParams = new URLSearchParams()
		reqParams.append('client_id', setting.linuxdoClientId)
		reqParams.append('client_secret', setting.linuxdoClientSecret || c.env.linuxdo_client_secret || '')
		reqParams.append('code', code)
		reqParams.append('redirect_uri', c.env.linuxdo_callback_url || redirectUri)
		reqParams.append('grant_type', 'authorization_code')
		reqParams.append('code_verifier', codeVerifier)

		const tokenRes = await fetch("https://connect.linux.do/oauth2/token", {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: reqParams.toString()
		})

		if (!tokenRes.ok) {
			throw new BizError(tokenRes.statusText)
		}

		const token = await tokenRes.json()

		const userRes = await fetch('https://connect.linux.do/api/user', {
			headers: {
				Authorization: 'Bearer ' + token.access_token
			}
		});

		if (!userRes.ok) {
			throw new BizError(userRes.statusText)
		}

		const userInfo = await userRes.json();

		userInfo.oauthUserId = String(userInfo.id);
		userInfo.active = userInfo.active ? 0 : 1;
		userInfo.silenced = userInfo.silenced ? 0 : 1;
		userInfo.trustLevel = userInfo.trust_level;
		userInfo.avatar = userInfo.avatar_url;
		userInfo.platform = 'linuxdo';

		return await this.saveAndLogin(c, userInfo)
	},

	async githubLogin(c, params) {

		const { code, redirectUri, codeVerifier } = this.loginParams(c, params);

		const setting = await settingService.query(c);
		this.assertEnabled(setting, 'githubSwitch');

		const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Accept": "application/json"
			},
			body: JSON.stringify({
				client_id: setting.githubClientId,
				client_secret: setting.githubClientSecret,
				code_verifier: codeVerifier,
				code: code,
				redirect_uri: redirectUri
			})
		});

		if (!tokenRes.ok) {
			throw new BizError(tokenRes.statusText);
		}

		const token = await tokenRes.json();

		if (token.error) {
			throw new BizError(token.error_description || token.error);
		}

		const userRes = await fetch('https://api.github.com/user', {
			headers: {
				Authorization: 'Bearer ' + token.access_token,
				'User-Agent': 'cloud-mail'
			}
		});

		if (!userRes.ok) {
			throw new BizError(userRes.statusText);
		}

		const userInfo = await userRes.json();

		userInfo.oauthUserId = String(userInfo.id);
		userInfo.username = userInfo.login;
		userInfo.avatar = userInfo.avatar_url;
		userInfo.platform = 'github';

		return await this.saveAndLogin(c, userInfo);
	},

	async googleLogin(c, params) {

		const { code, redirectUri, codeVerifier } = this.loginParams(c, params);

		const setting = await settingService.query(c);
		this.assertEnabled(setting, 'googleSwitch');

		const reqParams = new URLSearchParams()
		reqParams.append('client_id', setting.googleClientId)
		reqParams.append('client_secret', setting.googleClientSecret)
		reqParams.append('code_verifier', codeVerifier)
		reqParams.append('code', code)
		reqParams.append('redirect_uri', redirectUri)
		reqParams.append('grant_type', 'authorization_code')

		const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: reqParams.toString()
		});

		if (!tokenRes.ok) {
			throw new BizError(tokenRes.statusText);
		}

		const token = await tokenRes.json();

		const userRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
			headers: {
				Authorization: 'Bearer ' + token.access_token
			}
		});

		if (!userRes.ok) {
			throw new BizError(userRes.statusText);
		}

		const userInfo = await userRes.json();

		userInfo.oauthUserId = userInfo.sub;
		userInfo.username = userInfo.email;
		userInfo.avatar = userInfo.picture;
		userInfo.platform = 'google';

		return await this.saveAndLogin(c, userInfo);
	},

	async saveAndLogin(c, userInfo) {
		const identifier = userInfo.oauthUserId;
		const pattern = userInfo.platform === 'google' ? /^[\x21-\x7e]{1,255}$/ : /^\d+$/;
		if (typeof identifier !== 'string' || !pattern.test(identifier)) throw new BizError(t('oauthGrantInvalid'), 401);
		if (userInfo.platform !== 'linuxdo') userInfo.oauthUserId = `${userInfo.platform}:${userInfo.oauthUserId}`;
		const oauthRow = await this.saveUser(c, userInfo);
		const userRow = await userService.selectByIdIncludeDel(c, oauthRow.userId);

		if (!userRow) {
			const bindGrant = randomBase64Url();
			const grantHash = await sha256Base64Url(bindGrant);
			await c.env.db.prepare(`
				INSERT INTO oauth_bind_transaction (grant_hash, oauth_user_id, expires_time)
				VALUES (?, ?, datetime('now', '+10 minutes'))
			`).bind(grantHash, oauthRow.oauthUserId).run();
			return { userInfo: this.publicUser(oauthRow), bindGrant, token: null }
		}

		const JwtToken = await loginService.login(c, { email: userRow.email, password: null }, true);
		return { userInfo: this.publicUser(oauthRow), bindGrant: null, token: JwtToken }
	},

	async saveUser(c, userInfo) {

		const userInfoRow = await this.getById(c, userInfo.oauthUserId);

		if (!userInfoRow) {
			return await orm(c).insert(oauth).values(userInfo).returning().get();
		} else {
			return await orm(c).update(oauth).set(userInfo).where(eq(oauth.oauthUserId, userInfo.oauthUserId)).returning().get();
		}

	},

	assertEnabled(setting, switchKey) {
		if (setting[switchKey] !== 0) {
			throw new BizError(t('oauthDisabled'));
		}
	},

	async getById(c, oauthUserId) {
		return await orm(c).select().from(oauth).where(eq(oauth.oauthUserId, oauthUserId)).get();
	},

	async deleteByUserId(c, userId) {
		await this.deleteByUserIds(c, [userId]);
	},

	async deleteByUserIds(c, userIds) {
		await orm(c).delete(oauth).where(inArray(oauth.userId, userIds)).run();
	},

	async clearNoBindOathUser(c) {
		await c.env.db.batch([
			c.env.db.prepare(`DELETE FROM oauth_bind_transaction WHERE expires_time <= CURRENT_TIMESTAMP`),
			c.env.db.prepare(`DELETE FROM oauth WHERE user_id = 0 AND create_time < datetime('now', '-10 minutes')
				AND NOT EXISTS (SELECT 1 FROM oauth_bind_transaction WHERE oauth_user_id = oauth.oauth_user_id)`)
		]);
	},

	publicUser(row) {
		return {
			username: row.username,
			name: row.name,
			avatar: row.avatar,
			trustLevel: row.trustLevel
		};
	},

}

export default  oauthService
