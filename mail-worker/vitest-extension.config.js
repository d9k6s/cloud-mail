import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
	resolve: { alias: { '@': fileURLToPath(new URL('../mail-vue/src', import.meta.url)) } },
	test: {
		environment: 'node',
		include: ['test/extension-utils.spec.js', 'test/security-utils.spec.js', 'test/mail-security.spec.js', 'test/web-mail.spec.js']
	}
});
