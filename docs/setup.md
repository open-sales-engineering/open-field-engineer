# Setup

## Local development

Use Node.js 26+, npm and Docker Compose with a working container runtime.

```sh
npm ci
npm run dev:config
npm run dev:database
npm run db:migrate
npm run dev
```

Open `http://127.0.0.1:5173`. The dev command runs Vite and Express separately;
Vite proxies `/api` to the development backend on port 4311. Its public OAuth origin is
5173, so development callbacks must use that port.

`dev:config` creates `.env.development.local` with mode 0600, random database passwords, a
32-byte encryption key and the initial **development-only** login `admin` / `admin`.
The bootstrap email remains `admin@example.test`; `admin` is its development
login alias. Before workspace access, the server requires the current password
and a different new password of at least 12 characters, then rotates the session
and revokes older sessions. Closing/reloading the page cannot bypass this step.
Native file/offline authority is unavailable until it is complete.

The well-known login is accepted only with development configuration on a
loopback server/public origin, never in production or test mode. Do not expose
the development server publicly. Production profiles retain strong random
bootstrap passwords. Database passwords and encryption keys remain random in
both environments; read them locally, never paste them into issues or prompts.
Existing generated profiles and account passwords are preserved, not reset.

The `ofe_development` database binds to loopback port 55433 and uses its own
persistent volume. Note Vault files use `.ofe-data-development`. Production uses
the separate `.env.production.local` profile and `ofe` database; dev commands
cannot silently use it. Tests create temporary databases, never clear dev data,
and never load the production profile. See [environment isolation](environments.md).
An existing database from the previous prototype migration history needs the
[explicit baseline reset after merge](environments.md#prototype-baseline-reset);
the migration command will not delete or silently upgrade it.

## Container deployment

For an enforced encrypted-storage/full-recovery installation, use the separate
[Linux/LUKS operator profile](operator-storage-recovery.md). The conventional
development Compose setup below does not prove whole-volume encryption.

Generate separate production configuration, then:

```sh
npm run prod:config
npm run prod:build
npm run prod:up
```

The one-shot migration service waits for PostgreSQL, provisions the restricted
runtime role and applies checksummed migrations before starting the server.
The image includes the compiled server, document worker, migration CLI and web
client. Electron is not needed on the server.

The default published web port is loopback-only 4310. For a remote installation,
use an HTTPS reverse proxy and set `OFE_PUBLIC_URL` to the externally visible
origin. Set `OFE_TRUST_PROXY=1` only behind a single trusted reverse proxy.
Configure its forwarded headers and preserve SSE streaming without buffering.
Run `node apps/server/dist/index.js` for a built deployment or `npm start`
from a development checkout after building.
`npm start` selects `.env.production.local`, never development. Use
`npm run server:dev` / `npm run dev` for development. Existing production
installations can explicitly adopt their legacy config without moving data;
see [existing installations](environments.md#existing-installations).

Keep migration credentials out of the HTTP server environment. The runtime
database role must be neither a superuser nor `BYPASSRLS`; startup rejects such
a connection. The migration owner is trusted and requires `BYPASSRLS` (the
Compose administrator has it) because narrowly scoped worker-routing and
retention functions must operate across private rows. Those functions return
only routing identifiers or a deletion count, not business content.

## Login and workspaces

An empty installation requires `OFE_BOOTSTRAP_EMAIL` and
`OFE_BOOTSTRAP_PASSWORD`. Bootstrap runs once and does not reset existing users.
Remove bootstrap values from a long-lived production server after provisioning.
For fresh development, retain the generated profile to keep the `admin` alias;
its bootstrap password is not the current password after a successful change.
Restarting or rerunning configuration never resets an existing account.
Owners/admins invite members by email with a single-use, 72-hour invitation.
Existing users open the invitation link and choose **Sign in with an existing
account**, then confirm the signed-in email and choose **Accept invitation**.
If already signed in, the confirmation appears directly. **Use a different
account** signs out while retaining the pending invitation for that page;
**Cancel invitation** leaves existing memberships unchanged. A required initial
password change happens before accepting, including for accounts that currently
have no workspace membership.

Acceptance opens the invited workspace, even when the account belongs to other
workspaces already. Email-bound, expired or reused links cannot grant access,
and an existing membership's role is not silently replaced. New users can still
choose **Create invited account**. Registered SSO users can choose **Accept
invitation with SSO**; the invitation stays in server-owned OAuth state and is
consumed only with a matching verified identity.

Invitation tokens are removed from the URL, held only in page memory and never
saved to browser storage. If you reload before accepting, reopen the original
invitation link. Completed membership and workspace selection survive reload.

For a populated fictional walkthrough, choose **Create demo workspace** after
sign-in. It creates a separate owner-private, editable workspace with no copied
records, keys or live integration calls. **Reset demo workspace** refreshes only
its fictional data; reopening preserves edits. See [demo workspaces](demo-workspaces.md).

Roles are owner, admin, member and viewer. Shared business writes require a
non-viewer role. Company context, product/plan/pricing configuration and call
topic administration require an owner or admin; all members can read that shared
knowledge. Personal Career data, credentials, reminders, memory and
conversations remain private even from workspace administrators.

After login, open **Settings > Company context, topics and offerings** to describe
your own company, create call topics and add products/services with plans.
Configuration starts empty and needs no source-code or prompt edits. See
[company configuration](company-configuration.md) for license, metered and hybrid
examples, unknown-price semantics and historical-topic behavior.

**Settings > Features, navigation, shortcuts and setup** includes
**Enable all features by default**. Save personal preferences to adopt current
and future graduated features automatically. Experiments remain separate
explicit opt-ins. See [feature adoption](feature-settings.md).

For SSO, configure:

```dotenv
OFE_OIDC_ISSUER=https://your-identity-provider.example
OFE_OIDC_CLIENT_ID=your-registered-client
OFE_OIDC_CLIENT_SECRET=
```

Register `${OFE_PUBLIC_URL}/api/v1/auth/oidc/callback`. OIDC uses issuer/signature
verification, state, nonce and PKCE. Existing password accounts must explicitly
link their SSO identity while signed in. Matching an email address alone does
not link an account. New SSO users need an invitation.

## Model providers and BYOK

In Settings, add a provider protocol, API root, model ID and your own key.
Saving a provider does not generate tokens. Model listing tests the configured
endpoint without sending business records. IDs may also be entered manually.

| Protocol | API root example | API |
| --- | --- | --- |
| OpenAI | `https://api.openai.com/v1` | Chat Completions |
| OpenAI-compatible | Your server's `/v1` root | Chat Completions |
| Anthropic | `https://api.anthropic.com/v1` | Messages |
| Gemini | `https://generativelanguage.googleapis.com/v1beta` | Generate Content |

Saved keys are encrypted on the server, not stored in the browser or desktop
shell. A blank key field preserves an existing key. Deleting the configuration
removes its credential ciphertext. Keys never appear in prompts or API responses.

Environment-based keys require a platform administrator and an explicit
`OFE_ENVIRONMENT_KEY_ALLOWLIST`, containing standard provider-key names or
`OFE_SHARED_PROVIDER_*`. Arbitrary server variables, database URLs and the master
key cannot be selected as provider credentials. Never use `VITE_` for a secret.

For local models, choose OpenAI-compatible and the backend-reachable endpoint,
such as Ollama's `http://127.0.0.1:11434/v1` or LM Studio's
`http://127.0.0.1:1234/v1`. Loopback means the **server host**, not the desktop
client. A container needs an explicitly reachable model endpoint; its loopback
address is not the host's. HTTPS is required off loopback. Keyless mode is
available for compatible endpoints only.

Output-token limits and optional reasoning effort are per provider. The chosen
model must implement that provider's reasoning/thinking API; unsupported
settings fail explicitly. Anthropic thinking needs at least 1,536 output tokens.
Context-only models can disable function calling. See AI customization for
workflow instructions, model-tier mappings and bounded research budgets.

## API and MCP ecosystem

Settings supports native Slack/GitHub/Zendesk API connections and reviewed
Generic JSON REST definitions alongside MCP. Add credentials, review/permit
operations and enable. Explicitly paired equivalent operations choose API
before approval; API failures never retry through MCP.
See [integration setup, supported operations and routing](integrations.md).
Google/Outlook APIs remain in their dedicated calendar flow below.

**Settings > Integrations > Connector directory** lists vendor-hosted MCP
servers in tiers: GitHub, Google Workspace, Microsoft 365, Salesforce, HubSpot,
Atlassian, Vanta and Expensify first, then design, work tracking,
observability, finance, meeting and analytics services. Entries carry an
endpoint and a sign-in route, never organization, repository or credential
defaults. See the [connector directory](connector-directory.md) for the full
list and per-service prerequisites.

Three sign-in routes exist. **Automatic** registers an OAuth client with the
service while you connect. **Registered client** uses an OAuth app you created
with the vendor (Google, Microsoft, Salesforce, HubSpot, Slack and others
require one), with its client ID and issuer. **Token** uses an encrypted or
allowlisted bearer token. OAuth uses server-owned PKCE/state and encrypted
tokens. Register `${OFE_PUBLIC_URL}/api/v1/mcp/oauth/callback` on registered
clients. Background runs never register a client or launch sign-in.

An OAuth sign-in renews itself on use, under a per-connection lock, and asks
for offline access where the service offers it, so one sign-in lasts until the
service or your organization ends it or the connection needs new permissions.
Token connections can send the key in a custom header or scheme, and any MCP
connection can add fixed headers and encrypted secret headers. See
[stay signed in and authentication options](connector-directory.md#stay-signed-in).

For each connection, discover live tools, select permitted names, then enable
it. Research can use all enabled integrations or a selected subset. A searchable
catalog keeps large tool sets out of every model request; schema inspection and
execution remain separate. A changed tool schema, description or permission
hint blocks execution until fresh discovery and explicit review. Rediscovery
that changes a selected catalog disables the connection and clears the previous
selection. Changing an endpoint/authentication target also requires a fresh
disabled configuration and discovery, not carrying tool grants to a new server.
Every external execution requires exact argument
approval, including tools annotated read-only. Read-only/destructive annotations
are hints, not authority. No sampling, roots or arbitrary local execution is
offered to MCP servers.

Transport limits: Streamable HTTP, at most 1,000 discovered tools per server,
five discovery pages, 20 selected connections per run and 12 KB tool arguments.
Stdio, legacy SSE and task-only MCP tools are not implemented. A separate
one-repository issue-read adapter remains available; it is optional and exposes
no writes or cross-repository search.

## Google and Outlook calendars

Register server-side OAuth applications and configure the corresponding
`OFE_GOOGLE_CLIENT_*` or `OFE_MICROSOFT_CLIENT_*` variables. Microsoft tenant
defaults to `common`; use a tenant identifier when your installation requires it.
Register `${OFE_PUBLIC_URL}/api/v1/calendars/oauth/callback` with each provider.

Each user connects their own calendar in Work Week. Read access is separate
from optional event-creation scope. Tokens and cached events are private.
Disconnect removes saved tokens, cached events and outstanding authorization
state; revoke the app at the provider as well if you need to remove its grant.
The app does not claim that deleting a local token revokes an external grant.
Dispatches interrupted before their result was persisted become uncertain when
you open action history after two minutes; they are not retried automatically.

## Native mailboxes

Gmail and Outlook mailbox discovery/drafts use a separate native OAuth callback
and separately requested scopes. Register
`${OFE_PUBLIC_URL}/api/v1/mailboxes/oauth/callback` before enabling those features.
See [native mailbox setup and source policies](native-mailboxes.md).

## Desktop client

Build first, then run `npm run desktop` for the production profile or
`npm run desktop:dev` for the isolated development profile and Vite endpoint.
Named launchers take their URL from the selected private environment file's
`OFE_PUBLIC_URL`, ignoring inherited other-profile configuration. A directly
launched packaged client accepts `OFE_SERVER_URL` and otherwise defaults to
`http://127.0.0.1:4310`; remote servers require HTTPS.
`OFE_CLIENT_PROFILE_DIR` isolates a client's Chromium/configuration profile.

Native logging defaults to that writable profile's `logs/app.log`, never the
installed bundle. Settings configures its directory, byte cap and retention for
the next launch. Server logs use the selected environment's data base. See
[logging configuration and diagnostics](operations-diagnostics.md) for private
directory requirements, exact `OFE_LOG_*` / `OFE_CLIENT_LOG_*` overrides, UTC
rotation and 30-day retention. Do not mount logs on a read-only or disposable
container filesystem; keep the existing writable data volume or explicitly
configure a persistent private log volume.

The desktop shell has no business-data IPC, database, provider keys or backend.
It uses the same cookie login and API as the browser. Closing it does not stop
server tasks. HTTP(S) links open in the system browser; webviews and native
permission requests are denied. A failed initial connection shows a retry page.
Do not distribute server `.env` files with desktop packages.
