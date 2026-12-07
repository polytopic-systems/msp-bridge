import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    {
      // Same as wrangler's "Text" rule: pages and static files import as strings.
      name: 'text-modules',
      enforce: 'pre',
      load(id) {
        const file = id.split('?')[0];
        if (/\.(html|css|svg|sql)$|\.client\.js$/.test(file)) return `export default ${JSON.stringify(readFileSync(file, 'utf8'))};`;
        return null;
      },
    },
  ],
  resolve: { alias: { 'geoip-lite': fileURLToPath(new URL('./src/shims/geoip-lite.ts', import.meta.url)) } },
  test: { environment: 'node', include: ['test/**/*.test.ts'], testTimeout: 20_000 },
});
