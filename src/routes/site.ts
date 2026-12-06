/** The marketing page, the dashboard shell and their static files, with a strict CSP. */
import indexHtml from '../../web/index.html';
import appHtml from '../../web/app.html';
import siteCss from '../../web/site.css';
import appJs from '../../web/app.client.js';
import favicon from '../../web/favicon.svg';
import { clerkIssuer } from '../clerk';
import type { Env } from '../env';

function csp(env: Env): string {
  const clerk = clerkIssuer(env) ?? '';
  return [
    "default-src 'self'",
    `script-src 'self' ${clerk} https://challenges.cloudflare.com`,
    `connect-src 'self' ${clerk} https://clerk-telemetry.com`,
    "img-src 'self' data: https://img.clerk.com",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    'frame-src https://challenges.cloudflare.com',
    "worker-src 'self' blob:",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
  ].join('; ');
}

function headers(env: Env, type: string, cache = 'no-cache'): Record<string, string> {
  const h: Record<string, string> = {
    'content-type': type,
    'cache-control': cache,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'strict-transport-security': 'max-age=31536000; includeSubDomains',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  };
  if (type.startsWith('text/html')) h['content-security-policy'] = csp(env);
  if (env.SITE_ENV !== 'production') h['x-robots-tag'] = 'noindex, nofollow';
  return h;
}

const fill = (html: string, env: Env) =>
  html
    .replaceAll('{{CLERK_PUBLISHABLE_KEY}}', env.CLERK_PUBLISHABLE_KEY)
    .replaceAll('{{MCP_URL}}', `${env.SITE_URL.replace(/\/+$/, '')}/mcp`)
    .replaceAll('{{SITE_URL}}', env.SITE_URL.replace(/\/+$/, ''))
    .replaceAll('{{STAGING_BANNER}}', env.SITE_ENV === 'production' ? '' : '<div class="staging">Staging</div>');

/** CSP for the docs: Starlight's theme script is inline and its search (Pagefind) runs WebAssembly. */
const DOCS_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join('; ');

/** /docs/* from the static assets, /privacy as a stable link to the privacy policy. */
export async function handleDocs(req: Request, env: Env, url: URL): Promise<Response | null> {
  if (url.pathname === '/privacy' || url.pathname === '/privacy/') return Response.redirect(`${url.origin}/docs/privacy/`, 301);
  if (url.pathname === '/docs') return Response.redirect(`${url.origin}/docs/`, 301);
  if (!url.pathname.startsWith('/docs/')) return null;
  if (!env.ASSETS) return new Response('Docs are not built on this deployment.', { status: 404, headers: { 'content-type': 'text/plain' } });
  const res = await env.ASSETS.fetch(req);
  const out = new Response(res.body, res);
  const h = headers(env, out.headers.get('content-type') ?? 'application/octet-stream', out.headers.get('cache-control') ?? 'public, max-age=300');
  for (const [k, v] of Object.entries(h)) if (k !== 'content-type' && k !== 'content-security-policy') out.headers.set(k, v);
  if ((out.headers.get('content-type') ?? '').startsWith('text/html')) out.headers.set('content-security-policy', DOCS_CSP);
  return out;
}

export function handleSite(req: Request, env: Env, url: URL): Response | null {
  if (req.method !== 'GET' && req.method !== 'HEAD') return null;
  switch (url.pathname) {
    case '/':
      return new Response(fill(indexHtml, env), { headers: headers(env, 'text/html; charset=utf-8') });
    case '/app':
    case '/app/':
      return new Response(fill(appHtml, env), { headers: headers(env, 'text/html; charset=utf-8') });
    case '/site.css':
      return new Response(siteCss, { headers: headers(env, 'text/css; charset=utf-8', 'public, max-age=300') });
    case '/app.js':
      return new Response(appJs, { headers: headers(env, 'text/javascript; charset=utf-8', 'public, max-age=300') });
    case '/favicon.svg':
      return new Response(favicon, { headers: headers(env, 'image/svg+xml', 'public, max-age=86400') });
    case '/robots.txt':
      return new Response(env.SITE_ENV === 'production' ? 'User-agent: *\nAllow: /\nDisallow: /app\n' : 'User-agent: *\nDisallow: /\n', {
        headers: headers(env, 'text/plain; charset=utf-8'),
      });
    default:
      return null;
  }
}
