import jwtUtils from '../utils/jwt-utils';
import { isAllowedOrigin } from '../utils/origin-utils';
import KvConst from '../const/kv-const';
import permService from '../service/perm-service';

export async function getWsUser(env, token) {
	if (!token) {
		return null;
	}

	const result = await jwtUtils.verifyToken({ env }, token);
	if (!result) {
		return null;
	}

	const { userId, token: sessionToken } = result;
	if (!userId || !sessionToken) {
		return null;
	}

	const authInfo = await env.kv.get(KvConst.AUTH_INFO + userId, { type: 'json' });
	if (authInfo?.user?.userId !== userId || !Array.isArray(authInfo.tokens) || !authInfo.tokens.includes(sessionToken)) {
		return null;
	}

	return authInfo.user;
}

// 全部邮件通道：管理员或具备 all-email:query 的用户才能订阅。
export async function canWatchAllEmail(env, user) {
	if (!user?.userId) {
		return false;
	}
	if (user.email && env.admin && user.email === env.admin) {
		return true;
	}
	const keys = await permService.userPermKeys({ env }, user.userId);
	return keys.includes('all-email:query');
}

export function hasValidWsOrigin(request, env) {
	const origin = request.headers.get('Origin');
	return /^https?:\/\//.test(origin) && isAllowedOrigin(origin, { req: request, env });
}
