import { cloudflareTest } from '@cloudflare/vitest-pool-workers';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [
		cloudflareTest({
			wrangler: { configPath: './wrangler-extension-test.toml' },
			miniflare: {
				async outboundService(request) {
					const url = new URL(request.url);
					if (url.origin !== 'https://push.example.test' || request.method !== 'POST'
						|| request.headers.get('content-encoding') !== 'aes128gcm'
						|| !request.headers.get('authorization')?.startsWith('vapid ')
						|| request.headers.get('topic') !== 'mail-42'
						|| !(await request.arrayBuffer()).byteLength) {
						return new Response(null, { status: 400 });
					}
					return new Response(null, { status: url.pathname === '/expired' ? 410 : 201 });
				}
			}
		})
	],
	test: {
		include: ['test/extension-api.integration.spec.js']
	}
});
