---
title: Getting started
description: Sign in, add a Firewalla MSP account and connect your AI client.
---

## 1. Sign in and choose an organization

Open the [dashboard](https://mspbridge.polytopic.systems/app) and sign in or create an account with your email
address. MSP Bridge asks every user to choose or create an organization. A one-person shop can create an
organization just for itself.

The organization switcher at the top of the dashboard changes which organization you're working in. Everything on the
dashboard (accounts, settings, audit log) belongs to the organization shown there.

## 2. Add a Firewalla MSP account

You need to be an **admin** of the organization.

1. In the Firewalla MSP portal, go to **Account Settings → API** and create or copy an API token.
2. On the dashboard, open **MSP accounts** and choose **Add MSP account**.
3. Enter a name, your MSP domain (the address of your portal, such as `yourname.firewalla.net`) and the token.
4. Choose **Check with Firewalla** to confirm the token works and load your boxes.
5. Optionally pick a **box scope** or a **default box**, and decide whether to allow write tools.
6. Choose **Save account**.

The first account you add becomes the organization's default. See [MSP accounts](/docs/accounts/) for every setting.

## 3. Connect your AI client

Add `https://mspbridge.polytopic.systems/mcp` to your client. When it opens the sign-in page, sign in with the same
account and choose the organization whose accounts it should use. See [Connect a client](/docs/connect/) for
client-by-client steps.

## 4. Try it

Ask something like:

> Which of my Firewalla boxes are offline, and what alarms came in overnight?

The answer shows up in the [audit log](/docs/audit-log/), with every Firewalla API request it took.
