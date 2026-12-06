---
title: MSP accounts
description: Add, scope, rotate and remove Firewalla MSP accounts.
---

An MSP account is one Firewalla MSP domain and API token. An organization can have as many as it needs. Only org admins
can add, change or remove them; every member can use them.

## Fields

| Field | What it does |
| --- | --- |
| Name | Shown on the dashboard and to your AI. Also makes the **slug** (for example `harbor-dental`) used in the `account` argument. |
| MSP domain | Your portal's address, such as `yourname.firewalla.net`. Only `*.firewalla.net` domains are accepted, so a token is never sent anywhere else. |
| MSP API token | From **Account Settings → API** in the MSP portal. Checked against Firewalla when saved, then sealed. Only the last four characters are ever shown again. |
| Box scope | Optional. Limits every query to one box (by GID). |
| Default box | Optional. Used by single-box tools (Wi-Fi, device rename, rules) when no box is named. Queries still cover every box. |
| Write tools | Off by default. When on, org admins can use the 11 write tools on this account. Members never can. |

## Checking and rotating tokens

- **Check** calls Firewalla with the saved token (`GET /v2/boxes`) and records when it last worked.
- **Edit** with a new token checks the new token first; the old one is only replaced if Firewalla accepts it.
- Changing the MSP domain also re-checks the token against the new domain.

## Default account

**Make default** (or **Settings → Default MSP account**) chooses which account MCP calls use when they don't pass
`account`. The first account added becomes the default; removing it clears the default.

## Removing an account

**Remove** deletes the account and its sealed token at once. AI clients can no longer use it. Its audit entries stay
until the organization's retention period ends.
