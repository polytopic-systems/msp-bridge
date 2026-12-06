import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: { alias: { 'geoip-lite': fileURLToPath(new URL('./src/shims/geoip-lite.ts', import.meta.url)) } },
  test: { environment: 'node', include: ['test/**/*.test.ts'], testTimeout: 20_000 },
});
