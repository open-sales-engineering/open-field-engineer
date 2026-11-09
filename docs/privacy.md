# Privacy and limits

The app has no analytics/tracking script or real customer/internal-project
defaults. Regular workspaces start empty. An explicitly created owner-private
[demo workspace](demo-workspaces.md) contains labeled fictional records and
recorded samples, never copied real data or credentials. Its live providers,
integrations and automation remain disabled. Events and analytics are recorded
field work and derived business metrics, not telemetry.

## Server and client data

Business records, credentials, jobs and schedules live on the configured server.
Development uses its separate `ofe_development` database and private environment
profile, never production's data, keys or storage. Configuration generation does
not copy existing production data; legacy production adoption is explicit.
See [development/production isolation](environments.md).
The conventional development deployment does not encrypt PostgreSQL/Markdown
as a whole. The optional [Linux/LUKS operator
profile](operator-storage-recovery.md) verifies real encrypted storage before
starting protected Compose services and requires fresh signed runtime
admission. It includes a separately authenticated privileged full-state
encrypted backup/restore console. TLS, operator custody and independent
offsite retention remain necessary. Logical deletion is not forensic erasure
from journals or backups.

Credential values use server AES-256-GCM with a separate master key and
workspace/user/configuration/slot binding. Clients receive availability, not
saved values. Ordinary users cannot select arbitrary server environment
variables. The desktop has no business database or arbitrary privileged
business-data IPC. Its typed native bridge permits only explicit selected local
file operations, bound to the actual authenticated user/workspace/session and
configured main-frame origin. Local paths are not uploaded or treated as server
roots. Reviewed imports share their exact text; exports remain user-managed
local copies. The Chromium profile still holds normal login/browser state.

Optional native offline profiles encrypt an explicitly selected last-authorized
read-only copy. Original server/user/workspace/profile binding, passphrase and
rotating active-profile recovery keys protect it; native lock/suspend/manual
handling discards active keys and hides server content. No session, integration
credential or pending action is cached. Hints are non-secret local metadata.
Revocation cannot erase a previously authorized encrypted copy, and old archived
profile versions retain their old keys. This is not whole-PostgreSQL encryption
or protection for user-managed plaintext Markdown mirrors.

Shared company context, offerings/pricing, customer, call, manual demo, Vault, RFI,
release and event records are visible to
authorized workspace members. Career records, conversations, integration
credentials, calendars, reminders, schedules, Zendesk ticket mappings/snapshots,
CFP criteria/reports and memory are private to their owner.
Workspace admins cannot read someone else's private Career records
through the application. Trusted server/database operators remain a separate
administrative trust boundary.

Password sessions use HttpOnly cookies and expire; OIDC does not automatically
link identities by matching email. A current workspace membership and active
user are rechecked during server work.

## Model and integration disclosure

Running a workflow sends its selected evidence and prompt to that user's
configured provider. Provider privacy, retention and billing policies apply.
Relevant work Chat, playbooks, call preparation and follow-up drafting also
include active workspace company/product/pricing reference knowledge. Do not put
credentials or private personal data in company configuration. It is not
automatically included in private Career, CFP research or writing-style analysis.
Unknown prices remain unknown, and company knowledge cannot replace exact
source quotes, customer consent or external-tool approvals. See
[company configuration](company-configuration.md).

Local-compatible endpoints are backend-local/reachable, not automatically
desktop-local. Protected native offline viewing makes no model/tool/network
request and cannot write/synchronize business records. Offline generation would
still require a genuinely local provider and no external integrations.

Chat source planning sends the request and reviewed capability metadata to the
selected model before connecting integrations, not private Career context or
credentials. Optional model-capability inference requires explicit separate
consent and uses only fixed synthetic prompts. Observations contain numeric
telemetry/control metadata, not copied reasoning text or customer context.

Workspace research may inspect authorized shared business data; selecting a
customer restricts local customer reads. General research never reads private
Career evidence. Career/RFI/transcript workflows have stricter source and
tool-free generation boundaries. No output is a guarantee of factual accuracy.

Selecting a connector permits connection/discovery; executing still requires
approval of exact arguments. MCP annotations are not security guarantees.
Arbitrary remote tools do not inherit a universal customer filter. Review the
arguments, destination and vendor permissions before approval. Generic
integrations and user-specified feeds/providers require trusted endpoints and
operator-controlled server egress; application scoping is not a network sandbox.

Approved external effects cannot be undone by cancellation. Interrupted running
work is not replayed. Calendar writes have a separate confirmation/audit path
and uncertain outcomes are explicit, with no automatic retry. Disconnecting
deletes local tokens; external grants may need revocation at the provider.

Native/custom API and MCP connections coexist with per-operation API-first
pairings. Approval shows the actual API URL/method/body without authentication
headers. API errors never trigger a duplicate MCP attempt. Generic operation
definitions require trusted endpoints and operator-controlled egress, not an
assumption of a network sandbox.

Zendesk ticket fetching uses your explicitly approved API/MCP read, without a model.
Returned organization IDs must match the saved customer mapping. Snapshots are
bounded single-response caches, not a live or exhaustive inventory. They remain
private and are excluded from general Chat, automatic memory and core exports.
Clear the source to delete its local snapshot; customer/connection deletion also
cascades it. Private task history retains metadata, not copied ticket bodies.

## Memory and logs

Automatic memory is limited to committed work/career facts, with separate
purposes and customer scope. Pending proposals and unreviewed drafts are not
facts. Retention deletes expired unpinned content through bounded maintenance
and access-time cleanup. Pinning does not preserve a deleted source.
Forgetting leaves source suppression metadata so ordinary recapture cannot
undo the decision. Disabling capture/recall does not erase existing memories.

Provider error bodies and unknown exception text are not returned or logged.
Server logs use error codes/categories and safe SQLSTATE codes. Diagnostics
exclude credentials, source text, customer records and integration endpoints.
Request IDs help correlate API/native/task failures. Bounded rotating logs keep
only allowlisted operational metadata; ordinary downloads filter the actual
user/workspace and omit peer-private records. Corrupt/unavailable logs fail
explicitly. External server/container retention and backup policy remain an
operator responsibility. See [runtime diagnostics](operations-diagnostics.md).

## Exports and recovery

Core workspace JSON exports contain accounts, opportunities, calls/notes,
next steps, shared drafts and the current user's conversations. They exclude
credentials/configuration and dedicated workflow tables. Career, RFI, notes and
analytics have their own explicit exports.

Demo names, environment labels, reference links and notes are shared manual
business records, not environment credentials or verified deployment status.
No environment is contacted by creating/editing/deleting a demo. Missing
customer/call drafts are internal records only, not calendar invitations or
proof that a call occurred. Demo records require the full PostgreSQL backup;
they are not included in the core JSON export.

The protected Linux operator archives the entire stopped PostgreSQL cluster,
server files and original keys under independent authenticated encryption.
It restores into a new isolated encrypted generation, preserves original
ownership, invalidates sessions/approvals/jobs and disables schedules before
separate activation/start. Its root authority never becomes a workspace API.
Conventional deployments still need their own coherent protected backup
tooling. Verify users, ownership, attachments, source bindings and credential
decryption before serving traffic. Losing the master key or independent
archive passphrase makes the corresponding protected data unreadable.

Old desktop-only profiles are never opened, changed or automatically imported.
This release does not provide an automated v0.1-profile importer. The
Linux operator's full-server restore is separate from native offline recovery;
neither copies a SQLite profile over a PostgreSQL installation.

## Current scope

These are independent, functional workflow foundations, not a claim of
one-to-one parity with any other app. In particular:

- Registered-client OAuth and Streamable HTTP MCP are supported; DCR,
  stdio/legacy SSE and task-only MCP execution are not.
- Live integrations require operator/user credentials and provider app approval.
  Synthetic fixtures cannot certify a particular tenant's permissions or policy.
- Generic CRM lookup remains reviewed; dedicated native Salesforce policies add
  proved account/opportunity observations and exact approved self-team writes,
  not unrestricted or continuous CRM mutation.
- Native calendar/mailbox/chat/issue/recording discovery requires separate
  bounded policies. Transcript scouts and periodic Vault synchronization are
  not blanket filesystem access or permission to import private sources.
- Native calendar writes include self-only events and explicit own-invitation
  responses. Native mailbox writes create confirmed unsent drafts, never send
  mail or grant arbitrary attendee/calendar authority.
- Scheduling is interval-based; interrupted running tasks fail safely rather
  than resuming an arbitrary external-action checkpoint.
- Native signed updates require publisher-bootstrapped TUF policy and valid
  platform signing/notarization. Ordinary development packages cannot install
  updates; no update, signing or installation runs automatically. Model-token
  streaming and production high availability remain outside this setup.

Review technical claims, customer communications, attribution, commitments,
source coverage and every external action before relying on them.
