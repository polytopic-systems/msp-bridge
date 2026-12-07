---
title: Security
description: How MSP Bridge protects Firewalla MSP API tokens and your organizations.
---

## MSP API tokens

- **Entered once.** A token is typed into the dashboard over HTTPS, checked against Firewalla, and sealed before it is
  stored. The dashboard, the API and the audit log never show it again; only the last four characters.
- **Sealed per token.** Each token gets its own envelope: an X-Wing key encapsulation (ML-KEM-768, the NIST FIPS 203
  post-quantum standard, combined with X25519) agrees a fresh key, which AES-256-GCM uses to seal the token. Breaking
  it needs both ML-KEM-768 and X25519 broken, or the master key.
- **Bound to its place.** Each envelope is bound to its organization and account, so a sealed token copied into
  another row or organization does not open.
- **Master key kept apart.** The key that opens envelopes is a Cloudflare Worker secret, not stored in the database. A
  copy of the database alone opens nothing.
- **Sent only to Firewalla.** A token is opened only to call that account's `*.firewalla.net` MSP API over HTTPS.

## Sign-in and access

- Dashboard sign-in and MCP sign-in both go through Clerk. MCP clients use OAuth 2.1 with PKCE, and their access
  tokens are bound to `https://mspbridge.polytopic.systems/mcp`, so a token issued for another service is refused.
- Organization membership is checked on every MCP request (refreshed at least every five minutes), so removing
  someone from an organization cuts their access.
- Only org admins can add, change or remove MSP accounts, or use write tools.
- Write tools are off for every account until an admin turns them on.

## Token headers (no sign-in)

A client can send its own MSP API token in the `X-Firewalla-MSP-Token` header instead of signing in. MSP Bridge uses it
for that request only: it is not saved, not written to the audit log and not logged, and Cloudflare's per-request logs
are turned off for MSP Bridge so headers aren't recorded there either. The token is only sent to the `*.firewalla.net`
domain given in `X-Firewalla-MSP-Domain`. Write tools are offered only with `X-Firewalla-Write-Tools: true`. A
self-hosted copy can turn this mode off by setting the `MCP_TOKEN_HEADER` variable to `off`.

## The service

- Runs on Cloudflare Workers; data is stored in Cloudflare D1.
- Requests are rate limited per IP address (the dashboard API at 120 a minute, the MCP endpoint at 300 a minute).
- Pages are served with a strict Content Security Policy, and the dashboard can't be framed by other sites.

See the [privacy policy](/docs/privacy/) for what is stored and for how long.

## Reporting a security issue

Email [support@polytopic.systems](mailto:support@polytopic.systems) with the details. Please don't include live
Firewalla MSP tokens or other secrets in the message.
