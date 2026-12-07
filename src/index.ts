/**
 * MSP Bridge: a hosted, multi-tenant Firewalla MSP MCP server.
 *   /            landing page             /app     dashboard (Clerk sign-in, orgs, MSP accounts, audit log)
 *   /api/*       dashboard API            /mcp     MCP endpoint (Clerk OAuth)
 *   /docs/       documentation (Astro Starlight, static assets)   /privacy -> /docs/privacy/
 *   /.well-known/oauth-protected-resource[/mcp], /.well-known/oauth-authorization-server
 */
import type { Env } from './env';
import { errorResponse, json } from './http';
import { handleApi } from './routes/api';
import { handleAuthServerMetadata, handleMcp, handleResourceMetadata } from './routes/mcp';
import { handleDocs, handleSite } from './routes/site';
import { purgeAudit } from './store';

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (url.pathname === '/mcp' || url.pathname === '/mcp/') return await handleMcp(req, env, ctx);
      if (url.pathname === '/.well-known/oauth-protected-resource' || url.pathname === '/.well-known/oauth-protected-resource/mcp') {
        return handleResourceMetadata(env);
      }
      if (url.pathname === '/.well-known/oauth-authorization-server') return await handleAuthServerMetadata(env);
      if (url.pathname.startsWith('/api/')) return await handleApi(req, env, url);
      if (url.pathname === '/healthz') return json({ ok: true });
      const docs = await handleDocs(req, env, url);
      if (docs) return docs;
      return (await handleSite(req, env, url)) ?? new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
    } catch (e) {
      return errorResponse(e);
    }
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(purgeAudit(env));
  },
} satisfies ExportedHandler<Env>;
