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

const fill = (html: string, env: Env, stars: number | null = null) =>
  html
    .replaceAll('{{REPO_URL}}', `https://github.com/${REPO}`)
    .replaceAll('{{GH_STARS}}', starsHtml(stars))
    .replaceAll('{{CLERK_PUBLISHABLE_KEY}}', env.CLERK_PUBLISHABLE_KEY)
    .replaceAll('{{MCP_URL}}', `${env.SITE_URL.replace(/\/+$/, '')}/mcp`)
    .replaceAll('{{SITE_URL}}', env.SITE_URL.replace(/\/+$/, ''))
    .replaceAll('{{STAGING_BANNER}}', env.SITE_ENV === 'production' ? '' : '<div class="staging">Staging</div>');

export const REPO = 'polytopic-systems/msp-bridge';
const STARS_TTL_OK = 3600;
const STARS_TTL_MISS = 600;

/** The repo's star count from GitHub's API, cached at the edge; null while it can't be read (repo private, rate limit, timeout). */
export async function repoStars(): Promise<number | null> {
  const key = new Request(`https://msp-bridge.internal/github-stars/${REPO}`);
  const cache = typeof caches !== 'undefined' ? (caches as unknown as { default: Cache }).default : null;
  const hit = await cache?.match(key).catch(() => undefined);
  if (hit) {
    const n = Number(await hit.text());
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  let stars: number | null = null;
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'msp-bridge-site', 'x-github-api-version': '2022-11-28' },
      signal: AbortSignal.timeout(1500),
    });
    if (res.ok) {
      const body = (await res.json()) as { stargazers_count?: unknown; private?: unknown };
      if (body.private !== true && typeof body.stargazers_count === 'number') stars = body.stargazers_count;
    }
  } catch {
    /* timeout or network: show the badge without a count */
  }
  const ttl = stars === null ? STARS_TTL_MISS : STARS_TTL_OK;
  await cache?.put(key, new Response(stars === null ? '-1' : String(stars), { headers: { 'cache-control': `max-age=${ttl}` } })).catch(() => undefined);
  return stars;
}

const compact = (n: number) => (n < 1000 ? String(n) : n < 10000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : `${Math.round(n / 1000)}k`);

/** The count half of the GitHub badge, or nothing when the count isn't available. */
export const starsHtml = (stars: number | null) =>
  stars === null ? '' : `<span class="gh-count" aria-label="${stars} GitHub stars"><svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.75.75 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z"/></svg>${compact(stars)}</span>`;

/** Shown at /app on a self-hosted copy that has no Clerk publishable key yet. */
const setupPage = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MSP Bridge: finish setup</title><link rel="stylesheet" href="/site.css"></head><body><main class="wrap" style="padding:80px 24px;max-width:720px">
<h1>Almost there</h1><p>This copy of MSP Bridge has no Clerk keys yet. Set <code>CLERK_PUBLISHABLE_KEY</code> and
<code>CLERK_SECRET_KEY</code> from your own Clerk application (Workers &amp; Pages → this Worker → Settings → Variables and
Secrets), then reload.</p><p>Step by step: <a href="/docs/self-host/">Self-hosting MSP Bridge</a>.</p></main></body></html>`;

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

export async function handleSite(req: Request, env: Env, url: URL): Promise<Response | null> {
  if (req.method !== 'GET' && req.method !== 'HEAD') return null;
  switch (url.pathname) {
    case '/':
      return new Response(fill(indexHtml, env, await repoStars()), { headers: headers(env, 'text/html; charset=utf-8') });
    case '/app':
    case '/app/':
      if (!clerkIssuer(env)) return new Response(setupPage, { status: 503, headers: headers(env, 'text/html; charset=utf-8') });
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
