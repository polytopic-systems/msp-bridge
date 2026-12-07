# MSP Bridge

A hosted, multi-tenant [Firewalla MSP](https://firewalla.com/pages/msp) MCP server on Cloudflare Workers, by
[Polytopic Systems](https://github.com/polytopic-systems). Free to use at **[mspbridge.polytopic.systems](https://mspbridge.polytopic.systems)**
([docs](https://mspbridge.polytopic.systems/docs/), [privacy](https://mspbridge.polytopic.systems/privacy)).

Run your own copy on your Cloudflare account:

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/polytopic-systems/msp-bridge)

The button copies this repo to your GitHub, creates the Worker and its D1 database, and asks for your own
`CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` and `MASTER_KEY`. You set up the Clerk application yourself (Organizations
on, CIMD or DCR on, `user:org:read` allowed). Step by step: [Self-hosting](https://mspbridge.polytopic.systems/docs/self-host/).

Built on [amittell/firewalla-mcp-server](https://github.com/amittell/firewalla-mcp-server) by Alex Mittell. See
[Credits and license](#credits-and-license).

- **Landing page** at `/`, **dashboard** at `/app` (Clerk sign-in, organization switcher, MSP accounts, audit log, settings).
- **MCP endpoint** at `/mcp` (Streamable HTTP, stateless), protected by **Clerk OAuth** (Clerk is the authorization
  server; this Worker is the protected resource, RFC 9728 metadata at `/.well-known/oauth-protected-resource/mcp`).
- **Tenancy:** a tenant is a Clerk organization (a user can be in many; their own "personal" organization works the
  same). An organization holds any number of Firewalla MSP accounts (MSP domain + API token, optional box scope).
- **Tools:** the 28 read and 11 opt-in write tools of
  [amittell/firewalla-mcp-server](https://github.com/amittell/firewalla-mcp-server) (MIT), vendored with a few small
  hosted-mode edits and data fixes (`scripts/patch-vendor.lua`, listed in `vendor/firewalla-mcp-server/PATCHES.md`), plus `list_msp_accounts` and an optional `account` argument
  on every tool.

## Security model

| Concern | How |
| --- | --- |
| MSP API tokens at rest | Sealed per token with a post-quantum hybrid envelope: X-Wing KEM (ML-KEM-768 + X25519, `@noble/post-quantum`) → HKDF-SHA256 → AES-256-GCM. The KEM keypair is derived from the `MASTER_KEY` Worker secret. Each envelope is bound (AAD + KDF info) to its tenant and account id, so it can't be moved to another row. See `src/vault.ts`. |
| Token exposure | Write-only: entered once in the dashboard, checked against Firewalla (`GET /v2/boxes`), sealed, never returned (last 4 characters only). Only sent to `*.firewalla.net` over HTTPS. |
| Who can change keys | Clerk org admins (`org:admin`). Members can use accounts and read the audit log. |
| Write tools | Off by default per account; an admin turns them on, and then only admins can call them. |
| MCP auth | Clerk OAuth access tokens, audience-checked against `<SITE_URL>/mcp`. Org memberships are read from Clerk's Backend API (cached 5 minutes in D1), so removing someone from an org cuts their access. |
| Audit | Every tool call: user, OAuth client, tool, arguments (secret-looking keys redacted), status, duration, and every MSP API request (UTC ms, method, path, status, latency) for matching against the MSP portal. Dashboard changes are always logged. Retention per org (default 90 days, daily cron purge). |
| Token headers (no sign-in) | A client may send `X-Firewalla-MSP-Token` + `X-Firewalla-MSP-Domain` instead of OAuth: one MSP, used for that request only, never stored, audited or logged; write tools only with `X-Firewalla-Write-Tools: true`. `MCP_TOKEN_HEADER=off` disables it. Workers invocation logs are off so headers aren't recorded. Accounts with sign-in remain the way to manage many MSPs. |
| Key rotation | Set the new `MASTER_KEY`, keep the old one as `MASTER_KEY_PREVIOUS`; envelopes open with either (key id in the envelope). |

## Layout

```
src/index.ts            router + cron
src/vault.ts            post-quantum envelope encryption
src/clerk.ts            sessions, OAuth tokens, memberships
src/store.ts            D1: accounts, tenant settings, audit log
src/mcp/server.ts       per-request MCP server, account resolution, write gating, audit
src/mcp/firewalla.ts    per-account upstream client cache, request recording, credential check
src/routes/             mcp.ts, api.ts (dashboard API), site.ts (pages, CSP)
web/                    index.html (landing), app.html + app.client.js (dashboard), site.css
vendor/firewalla-mcp-server/   upstream source (MIT), commit in UPSTREAM_COMMIT
migrations/             D1 schema
test/                   vitest (vault, MCP), test/workerd (end-to-end smoke test in workerd)
```

## Develop

```sh
npm install
cp .dev.vars.example .dev.vars      # CLERK_SECRET_KEY (dev instance), MASTER_KEY=$(openssl rand -base64 32)
npm run db:migrate:local
npm run dev                         # http://localhost:8787
npm test                            # unit tests
npm run test:workerd                # then: curl -s localhost:8788/all  (all 40 tools against a fake MSP API)
```

## Deploy

Staging (Clerk development instance "MSP Bridge", D1 `msp-bridge-staging`, already created):

```sh
npx wrangler secret put CLERK_SECRET_KEY --env staging   # sk_test_… from the Clerk dashboard, API keys
openssl rand -base64 32 | npx wrangler secret put MASTER_KEY --env staging
npm run deploy:staging                                    # https://msp-bridge-staging.info-32c.workers.dev
```

The staging MCP URL is registered with the Clerk development instance (`configure_mcp_server`).

Production (`mspbridge.polytopic.systems`, set up Dec 6 2026): Clerk production instance on
`mspbridge.polytopic.systems` (Frontend API `clerk.mspbridge.polytopic.systems`, its DNS records added in the
polytopic.systems zone), D1 `msp-bridge` (schema applied), production MCP URL registered with Clerk. Apple, GitHub and
Google sign-in are off in production until they get their own OAuth credentials; email codes work.

```sh
npx wrangler secret put CLERK_SECRET_KEY --env production   # sk_live_… from the Clerk dashboard, production instance
openssl rand -base64 32 | npx wrangler secret put MASTER_KEY --env production   # a NEW key, never staging's
npm run deploy:prod                                       # env.production; also creates the custom domain's DNS record
```

Without the production `MASTER_KEY`, sealed tokens can't be opened: keep a copy somewhere safe.

## Updating the vendored server

```sh
rm -rf vendor/firewalla-mcp-server/src && cp -r <upstream checkout>/src vendor/firewalla-mcp-server/
luajit scripts/patch-vendor.lua && npm run typecheck && npm test
```

Not affiliated with Firewalla Inc.

## Credits and license

- **MSP Bridge** ([mspbridge.polytopic.systems](https://mspbridge.polytopic.systems)) is made by
  [Polytopic Systems](https://github.com/polytopic-systems).
- The Firewalla MSP tools come from **[firewalla-mcp-server](https://github.com/amittell/firewalla-mcp-server)** by
  [Alex Mittell](https://github.com/amittell), MIT licensed. Thank you!

MSP Bridge is released under the [MIT License](LICENSE): use it, change it and ship it, free or paid, as long as you
keep the copyright notices. The vendored upstream code in `vendor/firewalla-mcp-server/` keeps its own
[MIT License](vendor/firewalla-mcp-server/LICENSE).

If you build on this project, please credit both, for example:

> Based on [MSP Bridge](https://github.com/polytopic-systems/msp-bridge) by Polytopic Systems and
> [firewalla-mcp-server](https://github.com/amittell/firewalla-mcp-server) by Alex Mittell.
