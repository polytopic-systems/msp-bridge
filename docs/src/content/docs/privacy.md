---
title: Privacy policy
description: What MSP Bridge stores, what it sends where, and how long it keeps it.
---

_Last updated: December 7, 2026_

MSP Bridge is a hosted MCP server for Firewalla MSP, run by Polytopic Systems at `mspbridge.polytopic.systems`. This
page describes what the service collects, why, who else handles it, and how long it is kept. It describes what the
service's code actually does.

## Summary

- We store your MSP accounts' settings, their API tokens in sealed (encrypted) form, organization settings, and an
  audit log of tool calls and dashboard changes.
- Firewalla data that your AI client asks for passes through MSP Bridge to the client. It is not stored, apart from a
  short in-memory cache.
- Sign-in is handled by Clerk. Hosting, the database and logs are on Cloudflare.
- No advertising, no analytics trackers, and we don't sell data.

## What we collect and why

### Your account (through Clerk)

Clerk runs sign-in. When you create an account, Clerk stores your email address and whatever else you give it (such as
your name and profile picture), your organizations and roles, and the sign-in data it needs. MSP Bridge's own database
keeps a copy of your memberships: your Clerk user id, each organization's id and name, and your role, to check access
quickly.

### MSP accounts

For each Firewalla MSP account an admin adds: its name and slug, MSP domain, optional box scope and default box,
whether write tools are on, the API token in sealed form plus its last four characters, which user added it, and when
it was created, changed and last checked.

The token is sealed before it is stored and is never shown again. See [Security](/docs/security/).

### Organization settings

Whether MCP calls are logged, how long audit entries are kept, and the default MSP account.

### Audit log

For each MCP tool call (unless an admin turns this off) and each dashboard change, we store: the time, your user id,
the AI client's OAuth client id, the tool or action, the MSP account, the arguments (keys that look like secrets are
replaced with `[redacted]`), the outcome and any error message, the duration, the Cloudflare request id, and each
Firewalla API request made (time, method, path with its query string, status and latency).

Arguments and Firewalla request paths can contain details from your network, such as search terms, IP addresses,
device MAC addresses, domains, and box, alarm or rule ids. The audit log does not store tool results.

### Firewalla data

When your AI client calls a tool, MSP Bridge calls the Firewalla MSP API with that account's token and returns the
result to your client. Results are not written to the database. They may be held in memory for up to two minutes as a
cache for later calls on the same account.

### MSP tokens sent in request headers

An MCP client can send a Firewalla MSP API token and MSP domain in request headers instead of signing in. MSP Bridge
uses them to answer that request and then discards them. They are not stored, not written to the audit log and not
logged, and no account or sign-in record is made.

### Operational logs

The service writes operational logs to Cloudflare: warnings and errors (for example, why a sign-in token was
refused) and a line for each Firewalla API request with its method and path (no query string). Paths can contain box
ids, device MAC addresses and alarm, rule or list ids. API tokens and Firewalla responses are not logged. Cloudflare
does not record request headers or details of each request for MSP Bridge: those request logs are turned off.

### Cookies

The dashboard uses Clerk's sign-in cookies. MSP Bridge sets no other cookies and loads no analytics or advertising
scripts. Clerk's telemetry is turned off.

## Who else handles data

| Service | What it does | What it receives |
| --- | --- | --- |
| [Clerk](https://clerk.com/legal/privacy) | Sign-in, organizations, OAuth for MCP clients | Your account details, memberships and sign-in activity |
| [Cloudflare](https://www.cloudflare.com/privacypolicy/) | Hosting, database (D1) and logs | Everything MSP Bridge stores and logs |
| Firewalla | The MSP API for your account | Requests made with your token, from MSP Bridge |
| Your AI client's provider | Runs the AI that calls MSP Bridge | The tool results you ask for, under their own privacy policy |

We don't sell or rent personal data, and don't share it with anyone else.

## How long we keep it

| Data | Kept |
| --- | --- |
| Audit log entries | For the organization's retention period: 90 days by default, 1 to 365 days as an admin sets it. Older entries are deleted daily. |
| MSP accounts and sealed tokens | Until an admin removes the account. Removing it deletes the sealed token at once. |
| Organization settings and the membership copy | While the service runs. The membership copy is refreshed from Clerk at least every five minutes while you use the MCP endpoint. |
| Cached Firewalla results | Up to two minutes, in memory. |
| Operational logs | Up to 7 days, as Cloudflare keeps Worker logs. |
| Your Clerk account | Until you delete it. |

## Your choices

- **Remove an MSP account** from the dashboard to delete its sealed token immediately.
- **Turn off logging** of MCP tool calls, or shorten retention, under **Settings** (org admins).
- **Leave an organization**, or have an admin remove you; MSP Bridge stops giving you its accounts within five
  minutes.
- **Delete your account** from the user menu on the dashboard. Clerk deletes your sign-in account. Audit entries that
  name your user id stay until their retention period ends.

## Security

Tokens are sealed with ML-KEM-768 and X25519 key encapsulation and AES-256-GCM, with the master key kept as a
Cloudflare secret outside the database. Connections use HTTPS. See [Security](/docs/security/) for details.

## Changes

When this policy changes, we update this page and the date at the top.

## Contact

For questions about this policy or your data, or to ask us to delete data we hold about you, email
[support@polytopic.systems](mailto:support@polytopic.systems).
