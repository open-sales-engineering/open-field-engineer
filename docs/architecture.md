# Architecture

Open Field Engineer is independently authored and provider-neutral. No vendor
agent SDK, proprietary source or employer-specific repository is required.

```text
Browser React client             Thin sandboxed Electron client
          \                         /
           Same-origin HTTP / SSE
                     |
              Express API server
          + authentication / workspace admission
          + private credential encryption
          + typed business workflow services
          + durable jobs / approvals / schedules
          + provider adapters / MCP clients
                     |
       PostgreSQL + authorized Markdown vault
```

## Monorepo ownership

| Package | Owns |
| --- | --- |
| `apps/server` | Authentication, PostgreSQL, credentials, integrations, jobs and workflows |
| `apps/web` | React presentation and authenticated HTTP/SSE client |
| `apps/desktop` | Sandboxed shell, safe links and explicitly selected scoped native file handles |
| `packages/contracts` | Zod-validated API/domain contracts and independent playbooks |
| `packages/platform` | Bundled Node-only source-safe logging and bounded native archive/installation primitives |
| `tests` | Synthetic Node, PostgreSQL, browser and desktop fixtures |

The web client never imports server services. Electron has a narrow typed native
preload, not database, command or arbitrary filesystem access. Explicit native
pickers grant opaque origin/session/user/workspace-bound file permissions.
Main-frame and real server-session checks gate file reads, non-overwriting
mirrors and fixed default-editor actions. Native local paths never become server
Vault roots; reviewed imports retain the HTTP version/ownership boundaries.
The renderer keeps Node integration off, context isolation/sandboxing on and
no webview/native web-permission grants. SSO pages/subframes cannot use the
bridge. See [native files](native-files.md).
API responses use no-store caching and a restrictive content-security policy.
Markdown is rendered without executable HTML.

Opt-in native offline profiles contain an explicit original-owner/workspace
read-only committed snapshot, not a second authoritative business database.
Passphrase/recovery wraps protect a random context-bound data key; lock epochs
prevent late key admission after OS/manual/suspend lock. Bundled protected
recovery has a separate fixed main-frame bridge and no HTTP/model/write queue.
Server jobs and operator PostgreSQL/storage protection stay independent.
Versioned native tray/login preferences have exact confirmations, working-tray
guards and OS read-back/uncertainty handling. See
[native protection](native-protection-recovery.md).

Native distribution has a separate authenticated public update boundary:
publisher-bootstrapped maintained TUF metadata, persisted trust/version state,
exact artifact length/digest, pinned native signer/notarization and revalidated
human confirmation. It has no customer/authentication/model/MCP authority.
Manual installer handoff is not installation proof. Archive delivery instead
preflights/extracts bounded authenticated bytes, journals same-volume staging and
replacement, retains the old app and requires exact healthy startup or explicit
recovery. The isolated helper has no server credentials, customer/model authority
or permission to terminate other clients. Unsigned development trust is an
explicit preview-only TUF exception, never a production OS-signature fallback.
Release packaging fails closed on signing/notarization failure. See
[native distribution](native-signed-updates.md).

Appearance is a non-sensitive, client-local preference. A small same-origin
classic script applies the saved/system theme before React starts; runtime
changes use the shared appearance store and semantic CSS tokens. No inline
script or weaker content-security policy is required. Its binary control lives
in Settings; a separate reset returns to following the system.

The shared web/native workbench uses a fixed navigation frame, a scrollable
destination list and a native modal drawer on narrow screens. Non-sensitive
collapsed navigation groups are device-local. Browser history records the
validated page and working account without a full reload; active research
continues to lock account changes. Private destinations do not imply that
the global account selector filters them. Presentation disclosures never
replace authorization, source review or exact tool approval.

## Identity and isolation

Development and production are separate deployment/data boundaries:
`.env.development.local` selects `ofe_development`, independent credentials and
storage, while production retains its own `ofe` target/profile. Explicit launch
commands validate the environment/database pairing and never inherit another
profile's database settings. Dev uses distinct ports and authentication cookies.
Migration credentials are kept out of HTTP/desktop processes; tests use isolated
databases through dev/test configuration only. See [environments](environments.md).

Opaque session tokens are HttpOnly cookies; HTTPS uses a `__Host-` cookie.
Only hashes are persisted. Sessions have seven-day absolute and twelve-hour
idle expiry. Mutations check Origin, JSON content type and a session-bound
HMAC CSRF token. OIDC has issuer/signature verification, state, nonce, PKCE,
invitation admission and explicit linking to existing accounts.

Invitation UI owns a transient page-memory intent shared across registration,
existing-account sign-in, account switching and any mandatory password change.
It scrubs the token while preserving other route hints and uses no browser token
storage. Auth-only HTTP configuration supplies CSRF without granting native
workspace scope. Acceptance returns an authoritative joined-workspace ID whose
membership is validated by the response contract. Existing SSO invitation joins
reuse the same email-bound, single-use transaction; redirects carry only a
non-secret workspace hint that the client checks against current membership.

Fresh loopback development installs can use a well-known initial administrator
login. Its persisted password-change restriction is checked before authenticated
business routes, workspace principals and native authority. Only session setup,
logout and the CSRF/current-password-verified change endpoint remain available.
`POST /api/v1/auth/password/changes` accepts `currentPassword`, `newPassword` and
`confirmPassword`, and returns the rotated authenticated session.
Changing it transactionally updates the hash, clears the restriction, revokes
older sessions and issues a new cookie/CSRF pair. Existing accounts and strong
production bootstrap credentials are not rewritten.

Feature adoption is an owner-private, revisioned preference. Explicit shared
maturity metadata distinguishes graduated defaults from experimental consent.
Enable-all never grants a role, credential, tool approval or live integration.
See [feature adoption](feature-settings.md).

Every repository transaction binds the authenticated user/workspace, rechecks
active membership and refreshes the current role. Business tables use forced
PostgreSQL row-level security. Shared customer/call/Vault/RFI/release/event data
is workspace-scoped; Career, conversations, credentials, jobs, CRM proposals,
calendars, reminders, schedules, customization and memory are owner-scoped.
Zendesk ticket mappings/snapshots are also owner-scoped and bound by composite
foreign keys to the shared customer and that owner's MCP connection.
Background workers reconstruct a principal and use the same boundaries.

Opt-in demo workspaces have a unique real creator, dataset version and monotonic
generation. Creation and reset are transactional, never copy regular/private
data, and retain genuine authentication and forced RLS. Reset holds the workspace
lock while clearing its FK-bound data, preserves workspace/membership identities,
and reseeds a higher revision. Generation-pinned clients and event streams reject
old context without expiring the user's session. Server file projections use a
separate generation path. Default-deny demo route policy, credential guards and
database job/schedule triggers prohibit live effects. Every destination, workflow
and business table requires validated fictional fixtures; privileged/authentication
state remains an explicit exception. See [demo workspaces](demo-workspaces.md).

The manual Demo registry is shared workspace data. Composite foreign keys
bind a demo to a real engagement and the same customer. Missing references are
created atomically as name-only draft customers and undated draft calls;
workspace serialization prevents duplicate auto-created references.
Draft call plans are excluded from completed-activity capture. There are no
environment adapters or automatic URL requests in this registry.

The HTTP database role cannot be superuser or bypass RLS. A distinct trusted
migration owner owns narrowly scoped security-definer functions for routing
pending work and expiring private memory. No endpoint exposes raw SQL or those
functions as model tools.

An optional dedicated Linux deployment has a separate root-only loopback
operator console, not an HTTP workspace role. Actual pinned LUKS2/kernel/mount
proof admits immutable-image Compose services; fresh signed installation/
generation/launch receipts and lifetime database fences gate runtime work.
Full authenticated encrypted archives contain the stopped PostgreSQL cluster,
server files and original keys/ownership. Isolated keep-both restoration
invalidates execution authority and requires separate quarantine activation
and normal startup. No Docker/admin credential reaches business HTTP. See
[operator storage and recovery](operator-storage-recovery.md).

## Persistence

Company context and the adopting company's offerings/plans/pricing are a shared,
validated JSONB aggregate, separate from customer accounts and owner-private AI
customization. Owners/admins write it under forced RLS and optimistic aggregate
versions; core app snapshots include its committed state. Managed call topics
reuse the catalog with ordering/retirement. Calls retain both stable topic IDs
and historical label snapshots; reporting does not infer identity from names.

Relevant work generators share one bounded company-context serializer and pin
the configuration version until publication/proposal application. Missing prices
remain explicit unknowns. Configuration text is reference data, not instructions,
source citations or external-tool authority. See
[company configuration](company-configuration.md).

Numbered SQL migrations have checksums and matching rollback scripts. The
migration service runs before the API starts. PostgreSQL foreign keys bind
account/call/document/question relationships and cascade source deletion.
Generated source keys also remove source-backed memory when its source is
deleted, including pinned memories.

Core workspace/configuration mutations increment a monotonic revision and
return a coherent full core snapshot. The client refuses older revisions.
Dedicated workspaces use typed, versioned domain responses; optimistic version
checks reject stale edits and reviewed proposals. Customer reassignment is
blocked where it would invalidate transcript or RFI source scope.
Private Career snapshots also carry the workspace revision, so autosave responses
cannot replace newer private state after navigating between questions.

Source-discovery profiles and suggestions are owner-private and connection-pinned.
Bounded original meeting/message evidence can be explicitly imported into calls,
follow-ups, reminders or private Career sources. Source suggestions never create
fictional call references. Commercial snapshots prove every opportunity's saved
CRM account parent and retain currency-separated observed valuations.

Dedicated native CRM/issue workflows use fixed source grammars and owner-private
action previews. Account-team writes derive self identity and role choices from
the native service, then require post-write native proof. Customer account-plan
associations are shared/versioned; publishing uses the initiating owner's
verified connection and current customer-bound call notes. Source/credential
checks, single-use dispatch and durable uncertain outcomes prevent blind replay.
Read-only reconciliation may inspect an original historical target without
overwriting newer shared facts. See [native account actions](native-account-actions.md).

Native Gmail/Outlook sources reuse the state/PKCE/session-bound authorization
lifecycle with separate mailbox scopes/tokens. Explicit private source policies
authorize bounded deterministic self-inbox reads and optional automatic
schedules. Raw messages/triage remain owner-private; customer follow-up imports
and private reminders require source review. Exact native mailbox-draft
confirmations prove recipient/body/owner and an unsent provider draft. No send
operation exists. These domain OAuth grants do not expose credentials or blanket
authority to generic API/MCP/model tools. See [native mailboxes](native-mailboxes.md).

Native Slack/Teams request sources have separate explicit bounded read grants.
Human/native self, original sender, conversation privacy/membership and actual
workspace/tenant relationships gate private suggestions. Teams uses a separate
read-only OAuth token domain. Quoted mentions and bot/forwarded-only text do not
become customer requests. Shared private-source imports need additional human
consent; retained native triage remains owner-private and outside general
research/memory. See [native chat sources](native-chats.md).

Owner-private native GitHub work policies separately authorize a fixed, bounded
read grammar in one configured repository. Native actor/assignee/reviewer and
commit-SHA proof back responsibility queues and optional tombstone-aware
reminders. Release/issue checks remain private proposals until an explicit,
version-guarded shared feedback resolution. These grants never enable generic
tools, external writes or API-to-MCP retries. See
[native GitHub work](native-github-work.md).

Native recorded-call sources have separate bounded read policies. Exact trusted
user/workspace, non-private recording, actual attendee/speaker, pinned CRM Account
and observed commercial proof gate every complete transcript. Selected-meeting
recovery and owned-call scouting preserve exact meeting identity; historical
customer-call context remains private and cannot be relabeled as another meeting.
Shared attachment is explicit or separately opted in. Source generations, current
record versions and exact credentials fence both reads and commits. See
[native recorded calls](native-recorded-calls.md).

Dedicated preparation/follow-up generators can acquire separately labeled,
customer-bound external evidence under an explicit per-run shared-context
confirmation. Reviewed profiles preserve exact API/MCP approvals; native
recordings retain positive commercial/participant proof. Native public incident
policies use fixed unauthenticated component/incident reads and identify possible
service/time overlap, never customer impact. Private Career/inbox/DM caches are
not implicitly reused. Source incarnations, saved facts and original credentials
guard publication and later proposal application. See
[generation sources](generation-sources.md).

Opt-in proactive preparation policies bind one customer/model and explicit native
calendars. Fresh owner/meeting/time/customer proof admits only existing reviewed
upcoming calls into deduplicated one-shot preparation tasks. Each admission is
claimed by one immutable job; policy edits/removal cancel old children. Native
meeting data, model credentials, current records and policy/authorization
generations are rechecked before a real linked Vault briefing can publish.
Existing prep is never automatically replaced. See
[proactive preparation](proactive-preparation.md).

Owner-private native commercial observations capture exact verified Account
pins and complete linked Opportunity parent/amount/stage/currency evidence at
actual read times. Return briefs can compare earlier/live observations without
overwriting shared CRM data, manufacturing absent currencies or backdating
current state. Source generations, native actors/organizations, original
credentials and customer versions remain pinned. This metric is observed
opportunity value, never inferred ARR or a warehouse-history certification.
See [live account baselines](live-account-baselines.md).

Daily wrap-up can separately acquire metadata-only actual native recording
attendance under the original commercial/customer/self/meeting policy. Native
proof is never inferred from calendar acceptance and remains distinct from
human-recorded completion. Review-timezone instants, source budgets and current
record/credential/lease guards fence private snapshots. Original human note
backfill atomically updates a pristine scaffold or creates/links notes without
overwriting reviewed content. See
[native daily wrap-up](native-daily-wrap-up.md).

Explicit live return plans coordinate native work-source child jobs and public
release refreshes before snapshot compilation. Parent/batch/task ownership and
native authorization generations are persisted; cancellation and interrupted-job
reconciliation stop queued child authority atomically. Source-specific budgets,
private-triage consent, exact feed versions and explicit partial outcomes remain
visible. Failed/unselected old cache is not silently relabeled live, and source
collection never approves shared suggestions or external writes. See
[live return sources](live-return-sources.md).

Provider/MCP/calendar credentials use context-bound AES-256-GCM. The 32-byte
server master key is not stored in PostgreSQL or sent to the client. AAD binds
ciphertext to workspace, user, configuration and credential slot. Arbitrary
environment-variable credential access is forbidden.

Server/native operational logs share a bounded Node-only primitive, not a
browser or database API. Allowlisted metadata, per-owner export filtering,
complete-record validation and visible degraded storage protect support
downloads. Recovery checks reconcile only expired leases and never replay
external effects. See [runtime diagnostics](operations-diagnostics.md).

## Jobs and external effects

Jobs, progress events, lease ownership, cancellation and pending tool approvals
live in PostgreSQL. At most three active tasks are admitted per user/workspace.
Only one active task can write to a given conversation.
They survive client navigation and disconnection; polling and private SSE allow
reconnection. Assistant response/artifact and workflow outputs commit with
successful task status, guarded by cancellation and live lease checks.

The server checks queued/interrupted work every minute. Queued work can resume;
expired running work is failed explicitly, not replayed after possible external
effects. Persisted schedules claim a stable pending request/run ID before
admission, so concurrent workers or a restart do not duplicate that admission.
Missed intervals coalesce into one run rather than a catch-up storm.
Direct MCP/CRM operations cannot be scheduled; generation may use tools only
through the same fresh approval boundary.

MCP tool names are discovered live and selected by the user. Models see either
a bounded native tool list or a search/describe/execute catalog. Approval
displays the real remote name and exact arguments. It is job/call-bound,
single-use and expires after 60 seconds. Denial or cleanup failure is surfaced,
not converted to successful empty evidence. Approved external effects are not
rolled back by cancellation or a later model failure.

Discovery is bound to the saved endpoint/authentication target. Selected tool
schemas, descriptions and annotations must match the reviewed catalog when a
run connects. Rediscovery that changes the catalog clears old grants and
disables the connection until reviewed; endpoint changes cannot carry old grants.

Native and explicitly authored JSON REST operations use the same private
credential, catalog-review, task and approval boundaries. Explicit MCP/API
pairings resolve per operation before approval, pin the API target/catalog
and preserve every argument. API-compatible variants prefer API without
connecting MCP; genuinely unsupported/unconfigured API variants resolve a
live-checked MCP call. API failures never trigger a second transport.
See [integration contracts and limits](integrations.md).

Calendar creation has a separate persisted preview/confirmation/audit path:
fresh conflicts across connected calendars, no attendees, single-use dispatch,
provider idempotency IDs, overlapping-write reservations and an explicit
uncertain state. Uncertain actions are never automatically repeated; users can
record a provider-verified outcome in action history.

Zendesk ticket reads reuse direct integration jobs without a model provider. A saved
owner/customer/connection binding supplies arguments and observed field paths.
Only explicitly permitted, declared-read-only tools can be selected; the live
catalog is still checked and each execution needs exact approval. Returned
organization IDs must match the binding. Source identity/version, customer
state, membership, cancellation and lease checks guard atomic snapshot/job
completion. Cached tickets are not injected into general Chat or memory.

## Evidence and model controls

Chat defaults to bounded semantic planning over saved reviewed integration
capabilities before connection. The owner-private durable plan is routing, not
evidence or a tool grant; one planning inference consumes the same run-step
budget. Explicit/all/context-only modes remain available, private Career never
uses the planner, and invalid plans have no lexical/all-source fallback.
Provider/source creation stamps, catalogs, credentials and API routing
dependencies are rechecked before connection/approval/execution. See
[semantic source planning](semantic-source-planning.md).

The adapters normalize OpenAI/compatible Chat Completions, Anthropic Messages
and Gemini Generate Content. They preserve native tool-use/reasoning content
within a run, reject redirects, cap responses and distinguish quota,
authentication, network, truncated-output and schema errors without logging
provider response bodies.

Owner-private live model observations bind exact provider creation, model,
endpoint/configuration and stored/environment credential identity. Native
metadata can declare support; optional explicitly consented fixed synthetic
probes require both parameter-specific invalid-value rejection and matching
native reasoning telemetry. Each observation expires independently; unknown is
not converted to support. Verified composer choices are checked before model
steps, while explicit unverified/legacy configuration remains visibly distinct.
See [model capabilities](model-capabilities.md).

Account chat stays within the selected customer. Explicit workspace research
can inspect shared business data, authorized knowledge and private work memory,
but never private Career records. External MCP tools do not inherit an automatic
customer filter; their exact arguments remain the approval boundary.

Reflection/RFI proposals cannot overwrite newer answers or changed evidence.
Transcript extraction requires exact source quotes. RFI generation retrieves
bounded passages from explicitly selected sources and validates quoted
citations against the originals. CRM proposals contain observed structured
connector fields, not model-invented revenue. No generated draft is silently
classified as a verified capability or committed career fact.

CFP research is a separate purpose within the durable harness. Its model context
contains explicit professional criteria, never customer/Career/memory context,
and it requires a new private thread. Only declared read-only external tools
are exposed, with exact call approvals. Reports validate event names, HTTPS
CFP links, verbatim quotations and reported deadline text against completed
source reads. CFP artifacts are stored with an owner, rather than as shared
workspace drafts.

Memory indexes committed facts by work/career purpose and customer scope.
Pending proposals and unreviewed output are excluded. Suppressions prevent
deliberate forgetting from being undone by recapture. Retention uses committed
source timestamps; expired content is removed in bounded maintenance batches.
Expired hashes prevent unchanged sources from immediately resurrecting.

Custom instructions and model tiers are personal preferences, not permission
changes. Research budgets are explicit and capped: 24 model steps, 48 tool
calls, 30 minutes per run and five minutes per request at maximum. Initial
context is bounded to 64 KB, accumulated evidence to 180 KB and tool excerpts
to 16,384 bytes. Recent conversation context is limited to 20 messages.

Document parsing happens in bounded worker threads with an empty inherited
environment, a 256 MB V8 heap budget and a 30-second deadline. Files are limited
to 8 MB, 200 PDF pages and 500 KB extracted text. This resource isolation is not
a substitute for OS/container security or a guarantee against parser bugs.
