---
title: Self-hosting
description: Run your own copy of MSP Bridge on your Cloudflare account with the Deploy to Cloudflare button.
---

You can use the hosted service at [mspbridge.polytopic.systems](https://mspbridge.polytopic.systems) for free, or run
your own copy on your Cloudflare account. Your copy has its own sign-in, database and master key; nothing goes through
Polytopic Systems.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/polytopic-systems/msp-bridge)

## What the button does

- Copies this repository into your own GitHub or GitLab account.
- Creates a D1 database and the Worker on your Cloudflare account, and builds and deploys it. Later pushes to your
  copy deploy automatically.
- Asks you for three values: `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` and `MASTER_KEY`.
- MSP Bridge creates its database tables itself on first use.
- The site runs on the Worker's own `workers.dev` address. `SITE_URL` stays empty and the Worker uses its own URL.

## What you set up yourself

The button can't create a Clerk application or change Clerk settings for you, and it can't make the master key.

1. **A Clerk application.** Create one at [dashboard.clerk.com](https://dashboard.clerk.com). Email sign-in is enough.
2. **Organizations.** In Clerk, turn on Organizations. MSP accounts belong to an organization; a user's personal
   account works too.
3. **MCP sign-in for AI clients.** In Clerk, open **OAuth applications → Settings → Client onboarding** and turn on
   **Publish CIMD support** (and **Publish DCR support** for clients that need it). Under **Allowed scopes for dynamic
   clients**, allow `openid`, `profile`, `email` and `user:org:read`.
4. **Keys.** Copy the publishable key (`pk_…`) and secret key (`sk_…`) from Clerk's **API keys** page.
5. **Master key.** Run `openssl rand -base64 32` and keep a copy somewhere safe. It encrypts the Firewalla MSP API
   tokens you save; without it they can't be opened.

Then press the button, paste the three values when asked, and deploy. Open the Worker's address and sign in.

## Afterwards

- **Custom domain:** add it to the Worker in Cloudflare (**Settings → Domains & Routes**), then set the `SITE_URL`
  variable to it (for example `https://msp.example.com`). A Clerk production instance needs a domain of your own;
  a Clerk development instance works on `workers.dev` for trying it out.
- **Changing keys:** Cloudflare dashboard → your Worker → **Settings → Variables and Secrets**.
- **Rotating the master key:** set the new key as `MASTER_KEY` and the old one as `MASTER_KEY_PREVIOUS`.
- **Updates:** pull changes from [polytopic-systems/msp-bridge](https://github.com/polytopic-systems/msp-bridge) into your
  copy and push; Cloudflare redeploys it.

## Without the button

```sh
git clone https://github.com/polytopic-systems/msp-bridge && cd msp-bridge
npm install
npm run deploy        # creates the D1 database and the Worker; tables are created on first use
npx wrangler secret put CLERK_PUBLISHABLE_KEY
npx wrangler secret put CLERK_SECRET_KEY
openssl rand -base64 32 | npx wrangler secret put MASTER_KEY
```
