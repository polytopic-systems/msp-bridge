---
title: Audit log
description: What MSP Bridge logs, and how to match it with the Firewalla MSP portal.
---

Every organization has an audit log on the dashboard (**Audit log**). Every member can read it.

## What is logged

**MCP tool calls** (each `tools/call`, unless an admin turns MCP logging off):

- when (UTC, to the millisecond), who (user), and which AI client (OAuth client id);
- the tool and the account it used;
- the arguments, with any key that looks like a secret (token, password, API key) replaced by `[redacted]`, and long
  values shortened;
- `ok`, `error` or `denied`, the error message, and how long the call took;
- **every request sent to the Firewalla MSP API**: time, method, path with its query string, HTTP status and latency;
- the Cloudflare request id (ray id).

Tool results themselves are not logged.

**Dashboard changes** are always logged, whatever the setting: adding, editing, checking, rotating or removing an MSP
account, and changing settings. Tokens never appear in the log.

## Matching with the MSP portal

Each row lists the Firewalla API requests it made with their exact UTC time, method and path. Open a row to see them,
or choose **Export CSV**, which has one line per Firewalla request (`msp_at_utc`, `msp_method`, `msp_path`,
`msp_status`) next to the tool call, user and email. Apart from these, a token is only used when an admin checks it from the
dashboard: one `GET /v2/boxes` each time, logged as `account.create`, `account.update`, `account.rotate_token` or
`account.verify`. The **Check with Firewalla** button in the add and edit form also sends one `GET /v2/boxes`, which
is not logged.

## Settings

Under **Settings**, an org admin can:

- turn logging of MCP tool calls off or on (dashboard changes are always logged);
- set how long entries are kept: 1 to 365 days, 90 by default. Older entries are deleted once a day.
