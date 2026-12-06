---
title: Connect a client
description: Add MSP Bridge to Claude, Claude Code, Cursor and other MCP clients.
---

MSP Bridge is a remote MCP server with OAuth sign-in. There is nothing to install and no API key to paste into your
client.

| | |
| --- | --- |
| MCP URL | `https://mspbridge.polytopic.systems/mcp` |
| Transport | Streamable HTTP (stateless, JSON responses) |
| Authentication | OAuth 2.1 with PKCE, through Clerk |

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

## Updating the tool list

Clients load the tool list when a conversation starts. After MSP Bridge changes, reconnect and start a new
conversation to see the new list.
