---
title: Organizations and roles
description: Who can see and change what in MSP Bridge.
---

MSP Bridge uses Clerk organizations. Each organization has its own MSP accounts, settings and audit log, and nothing is
shared between organizations. You can belong to several, and switch between them on the dashboard.

| | Org admin | Org member |
| --- | --- | --- |
| Use the organization's MSP accounts through MCP | Yes | Yes |
| Use write tools (on accounts where they are on) | Yes | No |
| Add, edit, check or remove MSP accounts | Yes | No |
| Change settings (default account, audit log) | Yes | No |
| Read the audit log and export it | Yes | Yes |

Invite people and change roles from the organization switcher (**Manage organization**).

## Membership checks

Every MCP request is checked against your current Clerk memberships, refreshed at least every five minutes. When
someone leaves an organization or is removed, their AI client loses that organization's accounts within five minutes,
even if its access token hasn't expired.
