---
title: Connect a client
description: Add MSP Bridge to Claude, Claude Code, Cursor and other MCP clients.
---

MSP Bridge is a remote MCP server. There is nothing to install. There are two ways to connect:

- **Sign in (recommended):** your client signs in with OAuth and reaches every MSP account your organizations hold.
  This is the way to manage many MSPs from one place, with organizations, roles and the audit log.
- **Token headers:** for a single MSP, send your own MSP API token in headers and skip sign-in. See
  [Without sign-in](#without-sign-in-one-msp-with-token-headers).

| | |
| --- | --- |
| MCP URL | `https://mspbridge.polytopic.systems/mcp` |
| Transport | Streamable HTTP (stateless, JSON responses) |
| Authentication | OAuth 2.1 with PKCE, through Clerk, or MSP token headers |

## Claude (web, desktop and mobile)

Open **Settings → Connectors → Add custom connector**, paste the MCP URL, and choose **Connect**. Sign in and pick the
organization when asked.

## Claude Code

```sh
claude mcp add --transport http msp-bridge https://mspbridge.polytopic.systems/mcp
```

Then run `/mcp` in Claude Code to sign in.

## Cursor, VS Code, Windsurf and others

Add the server to your client's MCP settings:

```json
{
  "mcpServers": {
    "msp-bridge": { "url": "https://mspbridge.polytopic.systems/mcp" }
  }
}
```

## Choosing an organization and account

The sign-in page asks which organization the client should act for. Calls without an `account` argument use that
organization's default account. Every tool also takes an optional `account` (an account id or slug), so one connection
can reach the accounts of any organization you belong to. Ask your AI to run `list_msp_accounts` to see them.

How a call picks its account:

1. The `account` argument, if given: an account id, or a slug. A slug is looked up in the organization chosen at
   sign-in first, then across your other organizations; if it matches in more than one, use the id.
2. Otherwise the default account of the organization chosen at sign-in, or its only account.
3. Otherwise, if you can use exactly one account in all, that one.
4. Otherwise the tool asks you to pass `account`.

## Without sign-in: one MSP with token headers

For a quick start with a single MSP, a client that lets you set request headers (such as Claude Code, Cursor or VS Code)
can skip sign-in and send its own Firewalla MSP API token with every request:

| Header | Value |
| --- | --- |
| `X-Firewalla-MSP-Token` | Your MSP API token (MSP portal, **Account Settings → API**) |
| `X-Firewalla-MSP-Domain` | Your MSP domain, such as `yourname.firewalla.net` |
| `X-Firewalla-Box-Id` | Optional: limit every query to one box (GID) |
| `X-Firewalla-Default-Box-Id` | Optional: default box for single-box tools |
| `X-Firewalla-Write-Tools` | Optional: `true` to offer the 11 write tools. Off without it. |

```sh
claude mcp add --transport http msp-bridge https://mspbridge.polytopic.systems/mcp \
  --header "X-Firewalla-MSP-Token: YOUR_MSP_API_TOKEN" \
  --header "X-Firewalla-MSP-Domain: yourname.firewalla.net"
```

```json
{
  "mcpServers": {
    "msp-bridge": {
      "url": "https://mspbridge.polytopic.systems/mcp",
      "headers": {
        "X-Firewalla-MSP-Token": "YOUR_MSP_API_TOKEN",
        "X-Firewalla-MSP-Domain": "yourname.firewalla.net"
      }
    }
  }
}
```

MSP Bridge uses the token for that one request and keeps nothing: no account is saved, nothing goes to the audit log,
and the token is never logged. The token sits in your client's settings, so keep that file private. Only
`*.firewalla.net` domains are accepted.

This mode reaches one MSP account per connection and has no organizations, audit log or admin controls. To manage
several MSP accounts, share them with a team, or keep a record of every call, use [MSP accounts](/docs/accounts/)
with sign-in instead.

## Updating the tool list

Clients load the tool list when a conversation starts. After MSP Bridge changes, reconnect and start a new
conversation to see the new list.
