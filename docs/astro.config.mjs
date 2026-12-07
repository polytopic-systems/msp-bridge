// MSP Bridge docs (Astro Starlight). Built into ../web-dist/docs and served by the Worker's static assets at /docs/,
// so the docs ship with every `wrangler deploy` (wrangler.jsonc runs `npm run build:docs` first).
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

export default defineConfig({
  site: 'https://mspbridge.polytopic.systems',
  base: '/docs',
  outDir: '../web-dist/docs',
  trailingSlash: 'always',
  build: { format: 'directory' },
  telemetry: false,
  integrations: [
    starlight({
      title: 'MSP Bridge Docs',
      description: 'Documentation for MSP Bridge, the hosted MCP server for Firewalla MSP.',
      logo: { src: './src/assets/logo.svg', replacesTitle: false },
      favicon: '/favicon.svg',
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/polytopic-systems/msp-bridge' }],
      customCss: ['./src/styles/custom.css'],
      lastUpdated: false,
      pagination: true,
      sidebar: [
        { label: 'Overview', slug: 'index' },
        { label: 'Getting started', slug: 'getting-started' },
        {
          label: 'Using MSP Bridge',
          items: [
            { slug: 'connect' },
            { slug: 'accounts' },
            { slug: 'organizations' },
            { slug: 'tools' },
            { slug: 'audit-log' },
          ],
        },
        { label: 'Security', slug: 'security' },
        { label: 'Self-hosting', slug: 'self-host' },
        { label: 'Troubleshooting', slug: 'troubleshooting' },
        { label: 'Privacy policy', slug: 'privacy' },
      ],
      head: [{ tag: 'meta', attrs: { name: 'theme-color', content: '#07090c' } }],
    }),
  ],
});
