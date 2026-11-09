# Reviewed source discovery

**Knowledge > Source discovery** connects saved read operations to actual meeting,
transcript, message, reminder, Career and commercial workflows. It does not let
a model invent identities or turn a generic connector into a verified workflow.

First review and enable the API/MCP operation in Settings. Add a source profile,
choose its purpose and map the response's observed JSON fields. An API-first
pairing is resolved before approval; an API failure never retries through MCP.
The live resolved operation must still be declared read-only.

Profiles are private, versioned and pinned to the reviewed connection. Changed
connections require profile review. Scans use a half-open UTC window of at most
31 days, at most 500 source records and 500 KB of response data. Source text is
untrusted evidence, never instructions. Fixed arguments and derived window,
user, CRM-account or meeting values appear in the exact approval preview.

Scans are durable server tasks. Review the approval in **Server tasks**, then
reload suggestions. Navigation does not cancel a task. A timeout, changed source,
malformed reply or denied approval is an explicit failure, not an empty success.

## Admission and application

| Purpose | Required evidence and reviewed outcome |
| --- | --- |
| Meeting | Original start/end and participant emails; exact customer name/alias or email-domain match; reviewed import creates a real call. A same-customer/day call blocks duplication unless explicitly allowed. |
| Transcript / call intelligence | Meaningful original text, the selected saved call, matching date and customer participant domains. Applying attaches a deduplicated transcript, not an invented meeting. |
| Inbox / chat request | Observed requester, explicit self recipient, actionable source flag and a matched customer requester domain. Forwarded/copied framing is excluded. Applying creates a pending source-backed follow-up, without fabricating a call or sending a message. |
| Reminder / issue work | Original actionable evidence explicitly addressed to the current user. Applying creates a private reminder; deliberately deleted sources stay suppressed. |
| Career evidence | Meaningful original text. Explicit application imports only into the owner's private evidence library, never customer or general research context. |
| Commercial | A verified CRM identity on the same connection and exact account-parent proof for every returned opportunity. Applying stores observed seats, tier, segment and a verification snapshot. |
| Preparation context | Original dated text, participants, explicit non-private/non-direct classification and one customer scope. This is gathered directly inside a separately confirmed preparation/refinement run, not applied as a fake call/transcript import. |

Ambiguous customer matches require an explicit choice from observed candidates.
Changed or deleted customers block stale application. Suggestions are
single-review and source-deduplicated. Applying publishes customer evidence to
the shared workspace; private Career evidence and reminders stay owner-only.

Commercial snapshots separate currencies and exclude lost opportunities.
Milestone valuation uses observed amount, discount, period-day and year-day
values. Identical milestone identities count once; conflicting duplicates fail.
No model estimates or implied exchange rates are used. Verification snapshots
cannot be forged through ordinary customer editing.

Release contact/service-catalog profiles support reviewed metadata application,
public-source proof, ranking, private queues and explicit suppression; see
[Release intelligence](release-intelligence.md). Static catalog/commercial reads
use read-time observations rather than excluding old but current catalog records.
A source profile does not certify native provider permissions, complete pagination, automatic
transcript scouting, mailbox drafting or unattended read approvals. Those
capabilities are tracked separately in the coverage inventory.

Dedicated [generation source plans](generation-sources.md) acquire reviewed
preparation profiles, native qualified historical recordings and native public
service incidents while preserving each source's actual admission boundaries.
