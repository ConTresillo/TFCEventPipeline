# TFCEventPipeline deployment and handover

## Project status

This repository is integration boilerplate for the VIT event CMS. It includes signed webhooks, provider adapters, deduplication, encrypted OAuth storage, a local mock and a Cloudflare Worker entry point. It is not a production-ready, fully connected publisher. No official accounts, API credentials, registration URL or live event publishing have been configured.

The team taking ownership should use an authorized official institutional email to register or sign in, obtain organizer permissions, and confirm each provider's rules. Keep credentials in the institution's approved secret manager and Cloudflare secrets. Never commit credentials or share passwords in issues.

## Accounts and costs

- Luma MCP is available to any Luma account according to the [MCP guide](https://help.luma.com/p/mcp). The guide describes event management, while the [integrations overview](https://help.luma.com/p/integrations) still describes MCP as read-only. Verify actual authorized tools and permissions before relying on writes. The separate [Luma API](https://help.luma.com/p/luma-api) and [webhooks](https://help.luma.com/p/webhooks) require Plus.
- [Meetup API authentication](https://help.meetup.com/hc/en-us/articles/41454853218317-Which-API-authentication-should-I-choose) requires a Meetup Pro subscription for the client owner. This is a potential recurring cost.
- [Devfolio](https://guide.devfolio.co/docs/guide/set-up-your-first-hackathon-on-devfolio) advertises free student-run hackathons and partner pricing for companies. Organizer verification is required. MCP organizer creation access and pricing need confirmation from Devfolio.
- [Devpost](https://help.devpost.com/article/127-how-do-i-create-a-hackathon) offers a free student-only license with academic email verification and review. Company online hackathons can incur fees. MCP currently exposes participant tools; organizer creation is unavailable in the inspected list.
- [Cloudflare Workers Free](https://developers.cloudflare.com/workers/platform/pricing/) has usage limits. [Upstash Redis Free](https://upstash.com/pricing/redis) lists 250 MB, 500K commands/month and 10 GB bandwidth. Check current quotas before selecting plans. No AI model is required by this code.

A completely free four-platform automated deployment is unverified and Meetup API access requires Pro. Obtain institutional approval before purchasing any plan.

## Cloudflare Workers deployment

1. Install Node.js 22 or later and clone the repository. From its directory run

```powershell
npm ci
npm run build
npm test
npm run mock
```

In another terminal run `npm run send` to exercise the local fixture. Stop the mock before deployment.

2. Create an institutional Cloudflare account and a dedicated Upstash Redis database. Select the free plans if suitable. Copy the Redis REST URL and token from the database console. Redis stores publication records and encrypted OAuth tokens.

3. Authenticate and deploy the Worker

```powershell
npx wrangler login
npx wrangler deploy
```

Copy the HTTPS workers.dev origin printed by Wrangler. The Worker name is `tfc-event-pipeline`. A renamed existing Worker is a separate deployment, so retire any old Worker only after checking its traffic and secrets.

4. Set secrets individually. Wrangler prompts for each value. Use the actual Worker origin for PUBLIC_URL, and the actual official VIT registration page for VIT_REGISTRATION_URL.

```powershell
npx wrangler secret put PUBLIC_URL
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put CMS_WEBHOOK_SECRET
npx wrangler secret put TOKEN_ENCRYPTION_KEY
npx wrangler secret put UPSTASH_REDIS_REST_URL
npx wrangler secret put UPSTASH_REDIS_REST_TOKEN
npx wrangler secret put VIT_REGISTRATION_URL
```

Generate a 32-byte encryption key with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Store it securely. Generate separate random values for the admin password and CMS signing secret. Back up the encryption key securely. Changing it without re-encrypting stored tokens breaks access.

5. Configure only the providers you have permission to use. Start with Luma

```powershell
npx wrangler secret put ENABLED_PROVIDERS
npx wrangler secret put LUMA_MAPPING
```

Set ENABLED_PROVIDERS to `luma`. Open the Worker URL followed by `/oauth/start` and sign in as admin with ADMIN_PASSWORD. Authorize the official Luma account. Configure local environment variables PUBLIC_URL, TOKEN_ENCRYPTION_KEY and both Redis REST values securely, then run `npm run discover`. Set LUMA_MAPPING from the actual returned event tool schema as described in README. Include the VIT link in the description and an explicitly supported visibility setting. Do not publish if the tool lacks the required controls.

6. For Meetup, set the following secrets with values obtained from the authorized Pro account. The configured group must allow the account to publish.

```powershell
npx wrangler secret put MEETUP_CLIENT_ID
npx wrangler secret put MEETUP_MEMBER_ID
npx wrangler secret put MEETUP_SIGNING_KEY_ID
npx wrangler secret put MEETUP_PRIVATE_KEY
npx wrangler secret put MEETUP_GROUP_URLNAME
```

Add `meetup` to ENABLED_PROVIDERS only after confirming group permissions and venue requirements. Devfolio discovery uses `/oauth/devfolio/start` and `npm run inspect -- devfolio`. Devpost discovery uses `npm run inspect -- devpost`. Both organizer workflows currently require manual handoff.

7. Configure the CMS to POST signed events to `PUBLIC_URL/webhooks/cms/<provider>`. See README for the exact HMAC format. Use the same stable CMS event ID on retries. Verify with a unique test event and inspect the published URL and visibility. Restart or redeploy and test a second unique event to verify persisted credentials. Review pending records before retrying uncertain publications.

8. Monitor Worker logs, Redis usage and provider errors. Do not log tokens or guest data. Production hardening still includes a durable queue, rate limiting, alerting, update/cancellation support and live end-to-end tests.

## Meetup free publishing and MCP

Meetup offers [Starter](https://help.meetup.com/hc/en-us/articles/30611329944461-Meetup-Starter-The-Complete-Guide-for-First-Time-Organizers) to eligible first-time organizers in supported regions. It includes one group, two in-person events published per calendar month and up to 10 attendees per event. The limit counts the month of publication, regardless of event date. Online and recurring events require a paid plan. Accounts with previous paid organizer subscriptions may be ineligible. See [free organizer eligibility](https://help.meetup.com/hc/en-us/articles/40507261509645-Can-I-organize-a-Meetup-group-for-free).

The free Starter option supports manual event publishing. [New API OAuth consumers require an active Meetup Pro subscription](https://help.meetup.com/hc/en-us/articles/41453576628749-How-can-I-get-access-to-Meetup-s-API). [JWT credentials also depend on Pro](https://help.meetup.com/hc/en-us/articles/41467209211917-What-happens-to-my-API-access-when-my-Meetup-Pro-subscription-expires). A subscription does not guarantee API approval.

Live MCP checks on 31 December 2026 found the following.

- `https://mcp.meetup.com/mcp` returned an OAuth challenge. Its protected-resource metadata advertises identity scopes. Authenticated organizer tools remain unverified.
- `https://chatgpt-app.meetup.com/mcp` returned one tool from tools/list, `recommended_events_in_person_in_map`, for discovery.
- Neither check established an event-creation tool available to a free organizer.

The [Meetup ChatGPT app](https://chatgpt.com/plugins/plugin_asdk_app_6943e63ae0b4819185d8d108167e98cd) describes discovery. Keep the [GraphQL publishing adapter](https://www.meetup.com/graphql/guide/) for approved Pro access. If the institution needs a zero-cost pilot, use eligible Starter accounts for limited manual promotion and leave the automated Meetup adapter disabled. Do not assume an MCP login removes the Pro API requirements. Recheck current plan limits and authenticated schemas before rollout.
