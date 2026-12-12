# Connector directory

**Settings > Integrations > Connector directory** lists vendor-hosted Streamable
HTTP MCP servers you can connect in a few clicks. Search by name, or filter by
tier and category. An entry is only a starting point: the endpoint, sign-in
route and setup note. Nothing is connected, enabled or permitted until you sign
in, discover the live tools and choose the ones you allow.

The directory has no organization, tenant, repository or credential defaults.
It does not change [API-first routing](integrations.md): a paired API operation
still wins, and an API failure never retries through MCP.

## Connect a service

1. Open the directory and choose **Connect** on a service.
2. Pick a region or environment when the service has several endpoints.
3. Complete the sign-in route below.
4. Choose **Discover tools**, review them, select what you permit, then enable.

Every external call still needs exact argument approval.

| Sign-in | What you provide | When it applies |
| --- | --- | --- |
| Automatic | Nothing. The app registers its own OAuth client with the service, then opens sign-in. | The service supports OAuth Dynamic Client Registration. |
| Registered client | The client ID, optional secret and issuer of an OAuth app you created with the vendor. | The vendor requires an approved or pre-registered app. |
| Token | A personal or service token, stored encrypted or read from an allowed environment variable. | The vendor issues API tokens for its MCP server. |

For a registered client, add this redirect URL to the vendor app:
`${OFE_PUBLIC_URL}/api/v1/mcp/oauth/callback`. The connection form shows the
exact value for your server.

### Automatic sign-in boundaries

- Registration happens only while you are connecting in Settings. A background
  job never registers a client and never opens sign-in.
- The registered client and tokens are encrypted and owner-private. They are
  not returned to browsers or shared with other workspace members.
- The authorization server discovered at connection time is pinned. If the
  service later advertises a different one, runs stop with a reconnect request.
- The app asks for a public client with PKCE and falls back to a confidential
  client only when the service refuses public clients.
- Some services accept registration but admit only approved client names or
  redirect URLs. When sign-in cannot start, use a registered client or a token.
- The vendor redirects your browser back to the app, so `OFE_PUBLIC_URL` has to
  be the address your browser uses.

## Stay signed in

Sign in once. The connection renews itself for as long as the service allows.

- Each use checks the access token. Past half of its lifetime, or within five
  minutes of expiry, the app exchanges the refresh token for a new one first.
  Regular use therefore also keeps a sliding refresh token alive.
- If the service rejects a token that had not lapsed, the app renews once and
  repeats the request.
- Renewal runs one caller at a time per connection, so a rotating refresh token
  is never presented twice. A rotated refresh token replaces the stored one; a
  response without one keeps the one already held.
- Sign-in asks for offline access whenever the authorization server offers the
  `offline_access` scope. Services that use a different switch get it from the
  directory entry (Google: `access_type=offline` and `prompt=consent`).
- A renewal that fails for a passing reason (network, a 5xx from the service)
  keeps the sign-in. The run reports `OFE_OAUTH_REFRESH`; the next use retries.
- Background runs renew too. They never open a new sign-in.

Settings shows **Signed in, renews automatically** when a refresh token is
held, and **Signed in until this token expires** when the service issued none.

A new sign-in is needed only when:

| Cause | What you see |
| --- | --- |
| The service ended the sign-in: the refresh token expired from disuse, was revoked, or an organization policy (session lifetime, conditional access, password or MFA change) invalidated it. | `OFE_OAUTH_REQUIRED`, "Sign in again in Settings". |
| You need more permissions. Changing the scopes, endpoint, client or other authentication settings of a connection clears its sign-in and reviewed tools. | **OAuth sign-in required** on the connection. |
| The service issued no refresh token and the access token lapsed. | `OFE_OAUTH_REQUIRED`. Check the scopes and sign-in parameters below. |
| The service now advertises a different authorization server. | `OFE_OAUTH_ISSUER`. |
| You chose **Disconnect**. | **OAuth sign-in required**. |

The lifetime of a refresh token is the vendor's and your organization's
decision. The app cannot extend it, only avoid losing it early.

## Authentication options

Servers differ. **Advanced authentication** in the connection form covers the
common variations. Directory entries prefill what their vendor needs, and every
value stays editable.

| Option | Applies to | Use it when |
| --- | --- | --- |
| Token header and scheme | Token | The server reads the key from another header (`X-API-Key`) or without the `Bearer` word. Default: `Authorization: Bearer <token>`. |
| Additional headers | Any | The server needs a fixed, non-secret header on every request, such as a workspace, tenant or API version. Up to ten. |
| Secret headers | Any | The server needs more than one key, for example an API key and an application key. Up to five, encrypted, write-only. |
| Client authentication | OAuth | The authorization server needs a specific method: public client with PKCE, secret in the body, or secret as HTTP Basic. Default: negotiated. |
| Additional sign-in parameters | OAuth | The authorization request needs a vendor parameter such as `access_type`, `prompt` or `audience`. Up to ten. Parameters that secure the sign-in (`state`, `redirect_uri`, PKCE, `scope`, `resource`) cannot be set here. |
| Resource indicator | OAuth | Turn it off for authorization servers that reject the `resource` parameter (the Microsoft identity platform). |

Rules that always hold:

- Credentials never go in additional headers. `Authorization` is accepted only
  as the token header or a secret header.
- Headers the connection itself manages (`Host`, `Cookie`, `Content-Type`,
  `Mcp-Session-Id` and similar) cannot be set.
- Secret header values are never returned to the browser. Settings shows only
  which names hold a value. Keep a name without a value to preserve it.
- Custom headers are sent to the MCP endpoint only, never to an authorization
  server, and never across a redirect.
- Moving a connection to another endpoint drops its stored secret headers, so
  a key is not sent to a server it was not entered for.
- A `401` reports `OFE_MCP_AUTH`. A `403` reports `OFE_MCP_FORBIDDEN`: the
  credential works but lacks a permission.

## Services

<!-- directory:start -->
### Tier 1

| Service | Category | Endpoint | Sign-in |
| --- | --- | --- | --- |
| [GitHub](https://docs.github.com/en/copilot/how-tos/provide-context/use-mcp/set-up-the-github-mcp-server) | code | `https://api.githubcopilot.com/mcp/` | Token, Registered client |
| [Google Drive](https://developers.google.com/workspace/guides/configure-mcp-servers) | documents | `https://drivemcp.googleapis.com/mcp/v1` | Registered client |
| [Gmail](https://developers.google.com/workspace/guides/configure-mcp-servers) | mail | `https://gmailmcp.googleapis.com/mcp/v1` | Registered client |
| [Google Calendar](https://developers.google.com/workspace/guides/configure-mcp-servers) | mail | `https://calendarmcp.googleapis.com/mcp/v1` | Registered client |
| [Google Sheets](https://developers.google.com/workspace/guides/configure-mcp-servers) | documents | `https://sheetsmcp.googleapis.com/mcp/v1` | Registered client |
| [Google Docs](https://developers.google.com/workspace/guides/configure-mcp-servers) | documents | `https://docsmcp.googleapis.com/mcp/v1` | Registered client |
| [Microsoft 365 (Work IQ)](https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/mcp/overview) | documents | `https://workiq.svc.cloud.microsoft/mcp` | Registered client |
| [Salesforce](https://developer.salesforce.com/docs/platform/hosted-mcp-servers/guide/client-connection-overview.html) | crm | `https://api.salesforce.com/platform/mcp/v1/platform/sobject-all` (+1 more) | Registered client |
| [HubSpot](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/integrate-with-the-remote-hubspot-mcp-server) | crm | `https://mcp.hubspot.com` | Registered client |
| [Atlassian](https://support.atlassian.com/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/) | work | `https://mcp.atlassian.com/v2/mcp` | Automatic |
| [Vanta](https://developer.vanta.com/docs/vanta-mcp) | compliance | `https://mcp.vanta.com/mcp` (+2 more) | Automatic |
| Expensify | finance | `https://www.expensify.com/mcp` | Automatic |

### Tier 2

| Service | Category | Endpoint | Sign-in |
| --- | --- | --- | --- |
| [Figma](https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/) | design | `https://mcp.figma.com/mcp` | Automatic |
| [Notion](https://developers.notion.com/docs/get-started-with-mcp) | documents | `https://mcp.notion.com/mcp` | Automatic, Token |
| [Canva](https://www.canva.com/help/mcp-agent-setup/) | design | `https://mcp.canva.com/mcp` | Automatic |
| [Asana](https://developers.asana.com/docs/using-asanas-mcp-server) | work | `https://mcp.asana.com/v2/mcp` | Registered client |
| [Linear](https://linear.app/docs/mcp) | work | `https://mcp.linear.app/mcp` (+1 more) | Automatic, Token |
| [Datadog](https://docs.datadoghq.com/mcp_server/setup/) | observability | `https://mcp.datadoghq.com/v1/mcp` (+6 more) | Automatic, Token |
| [Stripe](https://docs.stripe.com/mcp) | finance | `https://mcp.stripe.com` | Automatic, Token |
| [Fireflies](https://docs.fireflies.ai/getting-started/mcp-configuration) | meetings | `https://api.fireflies.ai/mcp` | Automatic, Token |
| [Zoom](https://developers.zoom.us/docs/mcp/) | meetings | `https://mcp.zoom.us/mcp/zoom/streamable` | Registered client |
| [Brex](https://developer.brex.com/docs/mcp) | finance | `https://api.brex.com/mcp` | Automatic, Token |
| [PostHog](https://posthog.com/docs/model-context-protocol) | analytics | `https://mcp.posthog.com/mcp` | Automatic |
| Navan | finance | `https://mcp.navan.com/mcp` | Automatic |

### Tier 3

| Service | Category | Endpoint | Sign-in |
| --- | --- | --- | --- |
| [ClickUp](https://developer.clickup.com/docs/connect-an-ai-assistant-to-clickups-mcp-server) | work | `https://mcp.clickup.com/mcp` | Automatic |
| [Ramp](https://docs.ramp.com/developer-api/v1/guides/ramp-mcp-remote) | finance | `https://ramp-mcp-remote.ramp.com/mcp` | Automatic |

### More

| Service | Category | Endpoint | Sign-in |
| --- | --- | --- | --- |
| Slack | communication | `https://mcp.slack.com/mcp` | Registered client |
| Gong | meetings | `https://mcp.gong.io/mcp` | Automatic |
| Zendesk | support | `https://mcp.zendesk.com/integrations/mcp` | Registered client |
| Intercom | support | `https://mcp.intercom.com/mcp` | Automatic |
| Sentry | observability | `https://mcp.sentry.dev/mcp` | Automatic |
| Grafana Cloud | observability | `https://mcp.grafana.com/mcp` | Automatic |
| Box | documents | `https://mcp.box.com/` | Registered client |
| Miro | design | `https://mcp.miro.com/` | Automatic |
| monday.com | work | `https://mcp.monday.com/mcp` | Automatic |
| Airtable | work | `https://mcp.airtable.com/mcp` | Automatic |
| Pipedrive | crm | `https://mcp.pipedrive.ai/mcp` | Automatic |
| Attio | crm | `https://mcp.attio.com/mcp` | Automatic |
| Calendly | agreements | `https://mcp.calendly.com/` | Automatic |
| PandaDoc | agreements | `https://mcp.pandadoc.com/v1/mcp` | Automatic |
| Granola | meetings | `https://mcp.granola.ai/mcp` | Automatic |
| Apollo.io | enrichment | `https://mcp.apollo.io/mcp` | Automatic |
| Clay | enrichment | `https://api.clay.com/v3/mcp` | Automatic |
| ZoomInfo | enrichment | `https://mcp.zoominfo.com/mcp` | Automatic |
| Outreach | crm | `https://api.outreach.io/mcp/` | Automatic |
| Mixpanel | analytics | `https://mcp.mixpanel.com/mcp` | Automatic |
| Amplitude | analytics | `https://mcp.amplitude.com/mcp` | Automatic |
| Productboard | analytics | `https://mcp.productboard.com/` | Automatic |
| Vercel | infrastructure | `https://mcp.vercel.com/` | Automatic |
| Supabase | infrastructure | `https://mcp.supabase.com/mcp` | Automatic |
<!-- directory:end -->

The **More** group covers adjacent work for technical sellers, customer
engineers, forward deployed engineers and product teams: recorded calls,
support desks, observability, enrichment, agreements, analytics and hosting.

Endpoints and sign-in routes were checked against each service's own metadata
in December 2026. Vendors change them, gate them by plan or region, and some
are in preview. The entry's setup note and linked vendor page are the source of
truth; a listed service is not a certification of any tenant, license or scope.
Any other Streamable HTTP MCP server can still be added by URL.

Maintainers: the tables above are generated from
`packages/contracts/src/connector-directory.ts`. After changing the directory,
run `node scripts/connector-directory-doc.mjs`.

## Not in the directory

Stdio, legacy SSE and task-only servers are not supported, so vendors that
publish only a local server are left out. Services that accept only Client ID
Metadata Documents are also left out until the app supports them.
