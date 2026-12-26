const sources = {
	tw165: 'https://opdadm.moi.gov.tw/api/v1/no-auth/resource/api/dataset/29E8E643-88ED-4952-B21E-BD42A3B7108C/resource/8A92FCD2-C311-4DA8-8E72-DF3B51430B8A/download',
	phishDestroy: 'https://raw.githubusercontent.com/phishdestroy/destroylist/main/list.txt'
};
const day = 86400000;
const prefix = 'mail-security:v1:';
const shardCount = 24;

function shard(host) {
	let hash = 0;
	for (const char of host) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
	return hash % shardCount;
}

async function* lines(body) {
	const decoder = new TextDecoder('utf-8', { fatal: true });
	let pending = '';
	let bytes = 0;
	for await (const chunk of body) {
		bytes += chunk.byteLength;
		if (bytes > 32 * 1024 * 1024) throw new Error('oversized feed');
		const rows = (pending + decoder.decode(chunk, { stream: true })).split('\n');
		pending = rows.pop();
		if (pending.length > 4096) throw new Error('invalid row');
		yield* rows;
	}
	yield pending + decoder.decode();
}

export async function refreshFeed(kv, source, request = fetch) {
	const key = prefix + source;
	const prior = await kv.get(key, 'json');
	if (prior && Date.now() - prior.updated < day) return;
	const response = await request(sources[source], { redirect: 'error', signal: AbortSignal.timeout(30000) });
	if (response.status !== 200) throw new Error('feed unavailable');
	const shards = Array.from({ length: shardCount }, () => new Set());
	let header = source === 'tw165';
	let invalid = 0;
	for await (const line of lines(response.body)) {
		if (header) {
			if (!/^"?民國年月"?,"?網域"?,/.test(line)) throw new Error('invalid columns');
			header = false;
			continue;
		}
		if (!line.trim() || line.startsWith('#')) continue;
		const columns = source === 'tw165' ? line.match(/^(?:"(?:[^"]|"")*"|[^",]*),(?:"([^"]*)"|([^",]*)),/) : null;
		const field = source === 'tw165' ? columns?.[1] ?? columns?.[2] : line;
		let host = field?.trim().toLowerCase().replace(/\.$/, '');
		if (host && /[^\x00-\x7f]/.test(host) && /^[\p{L}\p{N}.-]+$/u.test(host)) {
			try {
				host = new URL(`https://${host}`).hostname;
			} catch {
				host = '';
			}
		}
		if (!host || host.length > 253 || !/^(?:[a-z0-9-]{1,63}\.)+[a-z0-9-]{2,63}$/.test(host)) {
			invalid++;
			continue;
		}
		shards[shard(host)].add(host);
	}
	const count = shards.reduce((total, hosts) => total + hosts.size, 0);
	if (count < Math.max(100, (prior?.count || 0) / 2) || invalid > count / 5) throw new Error('invalid feed');
	const version = crypto.randomUUID();
	for (const [index, hosts] of shards.entries()) {
		await kv.put(`${key}:${version}:${index}`, `\n${[...hosts].join('\n')}\n`, { expirationTtl: 7 * day / 1000 });
	}
	await kv.put(key, JSON.stringify({ version, updated: Date.now(), count }));
}

export async function feedStatus(kv, source) {
	const meta = await kv.get(prefix + source, 'json');
	return meta && { ...meta, stale: Date.now() - meta.updated > 3 * day };
}

export async function matchFeed(kv, source, hosts) {
	const meta = await feedStatus(kv, source);
	if (!meta || meta.stale) return null;
	const groups = new Map();
	for (const host of hosts) {
		const index = shard(host);
		if (!groups.has(index)) groups.set(index, []);
		groups.get(index).push(host);
	}
	const results = await Promise.all([...groups].map(async ([index, candidates]) => {
		const data = await kv.get(`${prefix}${source}:${meta.version}:${index}`);
		if (!data) return null;
		return candidates.some(host => data.includes(`\n${host}\n`));
	}));
	return results.includes(true) || (results.includes(null) ? null : false);
}
