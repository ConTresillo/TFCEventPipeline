# TFCEventPipeline

[Deployment, account setup and cost guide](DEPLOYMENT.md)

A TypeScript webhook bridge using the official MCP TypeScript SDK. The Worker receives signed CMS events, discovers tools through MCP, validates configured arguments against the live schema and calls the selected tool. No LLM or browser automation is involved.

## Local mock test

```powershell
npm ci
npm run build
npm test
npm run mock
```

In another terminal run

```powershell
npm run send
npm run send
```

The second response should contain the same ID and URL. Stop and restart the mock server, then send again to verify persistence. The mock uses a local file and a fictional MCP fixture. It never creates a Luma event. Delete .mock-store.json while stopped to reset the fixture.

## Live setup

Luma documents streamable HTTP and OAuth Client ID Metadata Documents at https://help.luma.com/p/mcp. Dynamic client registration is unsupported. The authorization server currently advertises authorization code with PKCE S256 and refresh tokens. This application hosts its own client metadata document at PUBLIC_URL/client-metadata.json. An HTTPS origin reachable by Luma is needed for the initial consent. The OAuth consent page is opened manually.

Use a Cloudflare Worker and an Upstash Redis REST database (free tiers subject to provider quotas). Redis holds durable deduplication records and AES-256-GCM encrypted OAuth credentials. Use a dedicated database and restrict access to its REST token. No local filesystem is required by the Worker.

1. Deploy the Worker with Wrangler after logging into Cloudflare. Set PUBLIC_URL to its actual HTTPS origin. Set the following secrets with `npx wrangler secret put NAME`.

   - PUBLIC_URL — HTTPS origin without a path
   - ADMIN_PASSWORD — long random password for the setup endpoint
   - CMS_WEBHOOK_SECRET — shared signing secret
   - TOKEN_ENCRYPTION_KEY — 32 random bytes encoded as base64
   - UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN — Redis REST connection

   Generate a key locally with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Keep the key backed up securely. Changing it makes existing credentials unreadable.

2. Open PUBLIC_URL/oauth/start manually over HTTPS. HTTP Basic username is `admin` and password is ADMIN_PASSWORD. Authorize the intended Luma account. The callback verifies state, issuer and PKCE. Do not share the setup password. The client metadata URL must be publicly accessible.
3. Discover the actual tools using the authenticated account. Set PUBLIC_URL, Redis REST variables and TOKEN_ENCRYPTION_KEY in your local shell to the same values used by the Worker, then run `npm run discover`. This calls tools/list and prints all pages including input schemas. No creation occurs. Protect the output if it contains account-specific information.
4. Inspect the returned event creation tool description and schema. Set LUMA_MAPPING as a JSON secret or Worker variable using the actual tool name and fields. The structure of the configuration is shown below with placeholders, which must be replaced from the discovered schema. There is deliberately no guessed Luma tool or schema.

```json
{
  "tool": "<discovered tool name>",
  "arguments": {
    "<actual title field>": "$event.title",
    "<actual start field>": "$event.start",
    "<actual visibility field>": "<actual unlisted value>"
  },
  "visibilityPointer": "/<actual visibility field>",
  "unlistedValue": "<actual unlisted value>",
  "idPointer": "/<result ID field>",
  "urlPointer": "/<result URL field>"
}
```

   The arguments object supports nested objects and arrays. Supported placeholders are $event.id, $event.title, $event.start, $event.end, $event.timezone, $event.description and $event.location. Missing optional fields are omitted from objects. Include every required schema field. JSON pointers refer to the argument object and the returned structured content or JSON text object. Inspect the actual result and adjust pointers as necessary. Review the tool's visibility semantics before enabling creation. If the tool cannot explicitly set unlisted visibility, leave mapping unset and stop live testing.

5. Configure the CMS to POST to /webhooks/cms. The expected JSON has required string fields id, title and start, and optional end, timezone, description and location. Dates must include an ISO 8601 offset or Z. Use a stable CMS event ID.

```json
{"id":"cms-123","title":"Example event","start":"2030-06-01T12:00:00Z"}
```

   Send `x-cms-timestamp` as Unix seconds and `x-cms-signature` as lowercase hex HMAC-SHA256 over the UTF-8 string `timestamp + "." + rawBody`. The timestamp window is five minutes. If the CMS uses a different signing scheme, adapt verify() to its documented scheme before deployment.

6. Use a unique test CMS ID and a clearly labeled unlisted event for the first live test. The sample sender creates a real event when pointed at the live URL. Set WEBHOOK_URL and CMS_WEBHOOK_SECRET in the local environment, then run `npm run send -- live-test-001`. Verify the returned Luma ID and URL and inspect visibility in Luma. Redeploy/restart the Worker and send a **different** test ID to verify publishing without another login. Repeating the same ID only verifies deduplication.

## Reliability and operations

- The SDK handles OAuth challenges and refresh when the server supports refresh tokens. Revocation or expiry of a refresh token requires renewed consent.
- A Redis lock serializes MCP operations to reduce concurrent refresh-token rotation. A durable pending record is written before tools/call. Ambiguous failures leave it pending, preventing automatic duplicate creation.
- For a pending record, inspect Luma and reconcile manually. Update `cms-luma:event:<URL-encoded CMS ID>` to a JSON created record with status, cmsId, lumaId and url if creation succeeded. Remove it only after confirming no event was created. A stale lock expires after 180 seconds. Avoid deleting records merely to retry.
- Successful records are retained indefinitely. Back up Redis and monitor storage quotas. This integration creates events only and does not apply subsequent CMS edits.
- HTTP 401 indicates a bad webhook signature. HTTP 409 indicates a pending record. HTTP 503 indicates configuration, upstream or lock failure. Inspect the store and Luma before retrying an ambiguous creation.
- The public metadata endpoint contains no secrets. OAuth tokens are encrypted before storage. Keep secrets out of logs and source control. Restrict access to the Worker and Redis dashboards.

## Cloudflare

`npx wrangler deploy --dry-run` checks bundling. `npx wrangler deploy` deploys using wrangler.toml. Cloudflare documents secret management at https://developers.cloudflare.com/workers/configuration/secrets/. No live deployment is performed by the local tests.

## Verification status

Local tests cover signed webhook rejection, MCP tools/list and tools/call against a fixture, encryption and deduplication across restart using the local store. The live Luma endpoint was checked and returned its OAuth challenge and metadata. Authenticated tool discovery, an actual unlisted Luma creation and publishing after a restart require account consent and configured durable storage and have not been verified.

# Adding and removing platforms

The adapter registry in `src/adapters.ts` is the single entry point. Each adapter implements `EventAdapter.publish`. Its implementation owns authentication, field mapping and durable idempotency. The webhook handler handles authentication and validation once.

- Enable providers with `ENABLED_PROVIDERS=luma` or a comma-separated list of registered IDs. An empty value disables all providers.
- Send to `/webhooks/cms/luma` or `/webhooks/cms/<provider-id>`. The original `/webhooks/cms` route defaults to Luma.
- Each request targets one provider. Send the same CMS ID to each desired provider. A failure for one provider does not republish to others.
- Remove a provider from ENABLED_PROVIDERS to disable it. Existing events and stored IDs remain intact.

## Documented HTTP APIs

For a provider with a documented JSON create endpoint and bearer authentication, configure HTTP_PROVIDERS as a JSON array. Example values below are placeholders, not working provider endpoints.

```json
[
  {
    "id": "partner",
    "endpoint": "https://api.example.com/events",
    "tokenEnv": "PARTNER_API_TOKEN",
    "body": {"title":"$event.title","start":"$event.start"},
    "idPointer": "/id",
    "urlPointer": "/url"
  }
]
```

Set ENABLED_PROVIDERS to `luma,partner` and store PARTNER_API_TOKEN as a Worker secret. Optional `idempotencyHeader` sends the encoded CMS ID in the specified header when the provider documents support. Verify visibility, required fields and response pointers with the provider's docs. The HTTP adapter only supports JSON POST and optional bearer tokens. For OAuth, multi-step publishing, or other protocols implement EventAdapter and register it in the available list. Never accept endpoints or credentials from webhook payloads.

## Registration ownership

Use one registration system per event. Store the provider event ID and registration URL with the CMS event. Display the provider URL as the registration button. A click is not a confirmed registration. Collect confirmed status only from an authenticated provider webhook or an authorized API. Keep provider IDs and registration status separate from CMS event IDs. Handle pending, approved, canceled and checked-in states independently. Deduplicate webhook deliveries and avoid storing guest data without a need and consent.

The current code publishes events and returns links. It does not yet ingest attendee webhooks or sync registrations. Luma webhook delivery should use a separate signed endpoint and a separate Luma webhook secret, following https://help.luma.com/p/webhooks. Luma documents Plus requirements for webhooks. For production, add a durable queue for slow publishing and webhook processing, with retries and a dead-letter review process. The current webhook waits for publishing to complete.

## Platform research

| Platform | Publishing and registrations |
|---|---|
| Luma | MCP advertises event creation; authenticated discovery and visibility verification remain pending. Guests register on the event page. Guest Registered and Guest Updated webhooks support status sync on Plus. [MCP](https://help.luma.com/p/mcp) · [Webhooks](https://help.luma.com/p/webhooks) |
| Devfolio | [Organizer dashboard](https://org.devfolio.co) supports setup and verification before listing. [Official MCP](https://guide.devfolio.co/docs/guide/devfolio-mcp) focuses on participant project submissions. Organizer creation via MCP has not been verified. [Application modes](https://guide.devfolio.co/docs/guide/modes) include review and online participation. Use the event application link. |
| Devpost | [Create a draft](https://help.devpost.com/article/127-how-do-i-create-a-hackathon) through the host workflow. Online company events involve sales. [Participants join](https://help.devpost.com/article/119-registering-for-a-hackathon) per hackathon. No public create API verified. |
| MLH | [Member event guidelines](https://static.mlh.io/docs/mlh-member-event-guidelines.pdf) describe an application and review process. Use the organizer's own registration page. No public create API verified. |
| Unstop | [Host workflow](https://unstop.com/blog/guide-to-organizing-coding-assessment) collects event and registration details and requires approval. Use the approved microsite link. No public create API verified. |
| HackerEarth | [Organizer support](https://help.hackerearth.com/how-can-i-host-a-college-contest-on-the-platform) directs organizers to an account manager. [Registration](https://help.hackerearth.com/registering-for-a-hackathon) uses the event form. No public create API verified. |
| DoraHacks | [Organizer dashboard](https://dashboard.dorahacks.io/hackathon/%24demo/event/schedule) requires an organization and review. Registration opens according to the event schedule. No public create API verified. |
| ETHGlobal | [ETHGlobal events](https://ethglobal.com/events) are organizer-run; participant applications and submissions use event dashboards. No general organizer create API verified. |
| lablab.ai | [AI hackathon guide](https://lablab.ai/guide/ai-hackathons) describes hosted events and participant teams. Contact the platform for organizer access. No public create API verified. |

These findings do not establish API access for your accounts. The listed platforms are not automatically enabled. Obtain documented partner endpoints or use manual organizer workflows until access is confirmed.

# Current platform support

Enable any combination with `ENABLED_PROVIDERS=luma,meetup,devfolio,devpost`. Each request targets one provider via `/webhooks/cms/<provider>`. The default remains Luma. For non-Luma routes the HMAC signed string is `timestamp + "." + provider + "." + rawBody`. For Luma it remains `timestamp + "." + rawBody`. The sender must sign the exact body bytes.

## Meetup

The adapter implements the documented GraphQL draft → publish → URL lookup flow. See the [GraphQL guide](https://www.meetup.com/graphql/guide/) and [authentication guide](https://www.meetup.com/graphql/authentication/). The server-to-server JWT flow requires a Pro account and an OAuth client with a signing key. Configure the following Worker secrets.

- MEETUP_CLIENT_ID
- MEETUP_MEMBER_ID
- MEETUP_SIGNING_KEY_ID
- MEETUP_PRIVATE_KEY (RSA PEM, actual newlines or escaped newline sequences)
- MEETUP_GROUP_URLNAME

The CMS event must include an end time. Creation uses the configured group and default venue settings; add a venue mapping after checking the input schema if your group requires one. Publishing makes the event visible to the group. A draft or pending record returns 409 for manual reconciliation after an interrupted publish. Inspect the saved providerId and the Meetup dashboard before completing or retrying. Live account access has not been tested.

Meetup RSVPs can be read with the documented event rsvps query. The adapter does not sync RSVPs yet.

## Devfolio and Devpost

These routes prepare a durable organizer handoff and return HTTP 202 with `action_required`, the event details and an organizer setup URL. They do not publish a hackathon automatically. [Devfolio](https://guide.devfolio.co/docs/guide/set-up-your-first-hackathon-on-devfolio) requires organizer verification. Its [MCP](https://guide.devfolio.co/docs/guide/devfolio-mcp) documents project submission assistance. [Devpost](https://help.devpost.com/article/127-how-do-i-create-a-hackathon) provides a host workflow with review and sales involvement for some events. No organizer creation API was verified for either platform.

After publishing manually, record the result with an authenticated POST to `/admin/handoffs/complete`. Use HTTP Basic authentication with username admin and ADMIN_PASSWORD over HTTPS. Example body

```json
{"platform":"devfolio","cmsId":"cms-123","providerId":"provider-id","url":"https://example.devfolio.co/"}
```

Use the actual URL and ID. The completion endpoint validates the platform domain. Subsequent webhook deliveries return the stored result. Registration occurs on the provider's application page. A future partner API can replace the handoff adapter once its contract is available.

## Verification

Unit tests use mocked upstreams for Luma and Meetup and check manual handoff completion. No live events have been created. Luma still requires an authorized account, discovered tool schema and mapping. Live Meetup publishing requires the Pro credentials above. RSVP synchronization and automatic Devfolio/Devpost publishing remain unimplemented.

# VIT registration links

Set `VIT_REGISTRATION_URL` to the actual HTTPS registration page on your official VIT domain. This is the default for all events. An event may supply a `registrationUrl` on the same origin to use its own page. The webhook rejects missing configuration and off-origin URLs. The description is prefixed with a registration link. Configure Luma's discovered mapping to include `$event.description` or `$event.registrationUrl`. HTTP adapters must map one of those fields too. Meetup uses the enriched description. Devfolio and Devpost handoffs include the enriched event for the organizer to copy.

Native platform buttons may still open platform registration. No supported native redirect override has been verified for these four platforms. Put the VIT link at the top of the description and label it as the official registration page. For Devfolio and Devpost, project submission may require native registration. For Luma, its [discovery rules](https://help.luma.com/p/featuring-your-event-on-luma) exclude events that require off-platform registration. Use external calendar listings where available, or accept that a Luma event directing guests off-site may be ineligible for discovery.

Treat the VIT database as the source of truth. A link click is not a registration. Existing published events need a separate manual edit or future update adapter to add the link. No platform native RSVP is automatically created.

# MCP capability inspection

The live Devpost endpoint at https://devpost.com/mcp supports unauthenticated tool discovery. The current tool list contains participant registration and project creation/submission tools, with no organizer hackathon creation tool. Creating a project would create the wrong resource. The official [Devpost plugin](https://chatgpt.com/plugins/plugin_asdk_app_6a330a7730c081919892632d5baaec58) identifies the endpoint.

Devfolio's [MCP documentation](https://guide.devfolio.co/docs/guide/devfolio-mcp) describes participant project submissions. Its live endpoint requires authorization to list tools. Its advertised OAuth scopes include hackathons.read and application/project writes. Organizer creation has not been verified. The [organizer setup guide](https://guide.devfolio.co/docs/guide/set-up-your-first-hackathon-on-devfolio) describes verification in the dashboard.

To inspect the current schemas:

```powershell
npm run inspect -- devpost
```

For Devfolio, deploy the Worker with PUBLIC_URL and the existing Redis/encryption/admin secrets, then open `PUBLIC_URL/oauth/devfolio/start` with the admin credentials and authorize read access. Configure the same PUBLIC_URL, Redis and encryption variables locally and run

```powershell
npm run inspect -- devfolio
```

These commands list tool schemas and never publish. Devfolio OAuth credentials are encrypted separately from Luma credentials. The client metadata document includes both callback URLs. Consent and live authenticated Devfolio discovery remain untested until an account authorizes access.

The publishing routes for Devfolio and Devpost remain explicit manual handoffs. Do not enable project submission tools as a substitute for organizer event creation. If a future authenticated schema exposes an organizer creation operation, implement and test its exact schema and permissions before replacing the handoff.


