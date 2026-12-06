---
title: Troubleshooting
description: Common problems and what to do.
---

**"Firewalla refused that API token for this MSP domain."**
Check that the domain is the one you sign in to the MSP portal with (`yourname.firewalla.net`) and that the token is
current under **Account Settings → API**.

**"No Firewalla MSP account is connected yet."**
The organization chosen at sign-in has no accounts. Add one on the dashboard, or pass `account` to use another
organization's account.

**"Several MSP accounts are available."**
Pass `account` (id or slug from `list_msp_accounts`), or set a default account under **Settings**.

**A write tool says it is off.**
An org admin has to turn on write tools for that account, and only admins can use them.

**My client still shows old tool descriptions.**
Clients load the tool list when a conversation starts. Reconnect MSP Bridge and start a new conversation.

**I was removed from an organization but my client still works.**
Membership is rechecked at least every five minutes; after that the organization's accounts are no longer available.

**Sign-in buttons for Google, GitHub or Apple are missing.**
Sign-in uses your email address for now.

## Getting help

If your problem isn't covered here, email [support@polytopic.systems](mailto:support@polytopic.systems). Include
the organization name and the time it happened, and never send your MSP token.
