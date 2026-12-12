# Fictional demo workspace

Sign in normally, then choose **Create demo workspace** above the current page.
Any signed-in member can create their own editable demo, including someone whose
regular workspace role is viewer. This does not change their regular permissions.
The web and thin desktop clients use the same server-owned demo.

The demo belongs only to its creator. It cannot invite members or share access
with another user. Creating or opening it never copies existing customers,
private Career records, provider configuration, credentials or files.

## What is included

The dataset uses made-up companies such as **ACME Inc**, **German Sandals GmbH**,
**Fantastic Cola Inc**, **Paper Rocket Ltd**, **Cloud Kittens Co**,
**Boring Widgets LLC**, and **Rubber Duck Factory Ltd**. All contacts, domains,
prices, transcripts, source evidence and reported outcomes are fictional.
Reference URLs use reserved `.test` domains and are not live services.

| Area | Demo examples |
| --- | --- |
| Company configuration | Fictional adopting company, products/services, seat, metered, hybrid, negotiated and unknown pricing, managed topics and catalogs |
| Customer work | Accounts in every status, currency-separated built-in and workspace-defined pipeline stages, built-in and workspace-defined engagement types, completed/scheduled/draft calls, next steps and manual demo environments |
| Evidence and writing | Original fictional transcripts, linked Markdown notes, knowledge, quoted follow-ups, feedback, RFI questions/sources/proposals, writing revisions and private CFP reports |
| Private work | Career periods, questions, evidence, answers/proposals, goals/contributions, weekly impact, memory, private imports, reminders and daily reviews |
| Sources and calendars | Cached calendar weeks, local corrections, alternate availability, analyses, fictional tickets, mailbox/chat requests, recorded calls, CRM observations, issue work and paused preparation policies |
| Task history | Recorded results for every workflow, including failed and canceled examples; all schedules are paused |

Dates are anchored when the demo is created or reset. Calendar samples include
the previous, current and next UTC week so timezone boundaries do not leave the
work-week view empty. Reset later to refresh date-relative examples.

## Safety and limits

The persistent **Fictional data / demo workspace** label distinguishes the demo
from regular workspaces. Local record editing, supported review actions and
exports retain normal validation, ownership, row-level security and conflict
checks.

**No live model, API, MCP, OAuth integration, feed refresh or scheduled job runs
in the demo.** Task and source histories are curated recorded samples, not proof
that a real model, customer, calendar or provider was contacted. Native sources
remain disconnected; no credentials, grants or privileged operator receipts are
synthesized. Model metadata has no verified reasoning choices or token limits.
Live integration/account-linking controls are disabled, and the server rejects
their requests even if a client tries to submit one directly.

Use a regular workspace for real providers, integrations and automation. The
normal sign-in remains real; there is no shared demo password or authentication
bypass. Native file selection remains an explicit user action, not a demo grant
over existing local folders or OS state.

## Open, leave and reset

The workspace selector includes **Demo workspace / fictional data**. Switch
back to a regular workspace at any time. The selected workspace is remembered
locally; private demo edits remain on the server across reloads and sign-ins.
**Open demo workspace** reuses the existing demo and preserves edits, even when
clicked concurrently.

Choose **Reset demo workspace**, confirm that demo edits will be discarded,
then choose **Reset demo data**. Reset replaces only that demo's scoped records
and advances its generation and revision in one transaction. Workspace identity,
membership and the real user session stay intact. A failed seed rolls back the
database changes; stale reset confirmations are rejected.

Server Vault and private Career projections use generation-isolated demo
directories. Reset switches to a fresh directory and removes the old generation.
If old file cleanup fails, the app reports the failure; those obsolete files
cannot be reopened by the new generation. Backups, user-managed exports and
explicitly retained encrypted offline copies are not forensic-erased.

Other clients with an old generation receive a reload prompt, not a sign-out.
An updated fixture version also offers an explicit reset. New releases never
silently replace demo edits.

## HTTP lifecycle

Both operations require a valid HttpOnly-cookie session, same-origin JSON and
the session's `X-OFE-CSRF` token. They return the standard `{ok,value}` envelope,
containing `workspaceId`, `demo` metadata and the refreshed authenticated session.

| Operation | Request | Result |
| --- | --- | --- |
| `POST /api/v1/demo-workspaces` | `{}`; no copy/source options | `201` on creation, `200` when reopening the existing personal demo |
| `POST /api/v1/demo-workspaces/:id/resets` | `{"expectedGeneration":1,"confirm":true}` | `200` with the new generation; `409` for stale confirmation; `404` for a regular or another user's workspace |

Stateful demo clients send `X-OFE-Demo-Generation` along with
`X-OFE-Workspace`; stale generations receive `OFE_DEMO_CHANGED`. The event
stream uses the equivalent `demoGeneration` query parameter and a dedicated
`demo-reset` event. A reset event does not expire the authenticated session.

## Adding or changing features

Dataset version 2 includes the owner-private **Enable all features by default**
preference, with graduated features enabled and no experimental opt-ins.
Reset an older demo explicitly to load the new example without overwriting
regular-workspace preferences or changing an account password.

Dataset version 3 adds a workspace-defined stage and engagement type, one
opportunity and several engagements that use them, a disconnected directory
connector with automatic OAuth client registration, and a disconnected
connector that authenticates with a custom token header, an additional header
and a secret header. Neither holds a credential.

**Demo fixtures are part of every data-bearing feature, not optional follow-up
work.** New fields, states and nested editors need meaningful linked fictional
examples and behavioral assertions, even when the feature reuses an existing
page, workflow or table.

1. Extend the relevant factory in `apps/server/src/demo-data.ts`,
   `demo-data-workflows.ts` or `demo-data-sources.ts`. Use existing validated
   contracts, owner/workspace bindings and internally consistent references.
2. Update `demoSeededTables` and the exhaustive `demoViewTables` declaration.
   Every workflow also requires an explicit `demoWorkflowSamples` entry.
   Authentication, credentials, actual filesystem receipts and operator
   authority are explicit exceptions, not an excuse to leave business features
   empty.
3. Extend the feature response/scenario checks in `tests/server/demo-data.test.ts`
   and the relevant browser/desktop flow. Include new contract kinds/states,
   valid local editing, stale/version behavior and the no-external-call boundary.
4. Classify a new local operation in `demo-policy.ts` only after confirming that
   it has no live source, credential or automation effects. Unknown routes are
   refused by default. Do not loosen the job/schedule database guards.
5. Bump `demoDatasetVersion` in `packages/contracts/src/demo.ts`, document the
   new examples, and let existing demo owners explicitly reset to obtain them.

`npm run check` includes a guard comparing all migrated tables with the seeded
table/exception inventory, exhaustive app destinations and workflow definitions.
Integration checks require actual nonempty rows, validated feature responses
and current contract variants. A declaration without data does not pass.
These structural checks complement, rather than replace, a new feature's
specific meaningful scenario assertions.

Focused commands:

```sh
npm test -- tests/server/demo-workspaces.test.ts tests/server/demo-data.test.ts tests/unit/demo-coverage.test.ts
npm run build
npm run test:browser -- tests/browser/demo-workspaces.spec.ts
npm run test:desktop -- tests/desktop/client.spec.ts
```
