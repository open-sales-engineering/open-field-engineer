# Native Slack and Teams request sources

Open **Source discovery > Add native chat source**. This is a fixed, bounded
native read workflow, not another name for a generic API/MCP tool.
Sources, original-message previews and triage remain private to the initiating
user/workspace. No message is sent or fictional call/transcript created.

## Slack

Choose an enabled, reviewed Slack API connection with your human user token.
The native workflow proves `auth.test` user/workspace identity and the matching
native user/email before reading source history. Bot/app identities are rejected.
The separately confirmed native read policy does not grant model tools or bypass
their exact per-call approvals.

Grant only the vendor scopes needed by your selected sources:
`users:read`, `users:read.email`, and the appropriate `channels:read/history`,
`groups:read/history`, `im:read/history` or `mpim:read/history`.
Explicit conversation IDs and optional bounded discovery coexist. Privacy comes
from native conversation metadata, not an ID prefix or optimistic default.
Private/direct reads require a separate explicit confirmation; private group
membership must be proved before history is read.

Original public/group requests must natively address the verified self user;
one-to-one DMs prove their recipient through native human-user access. Sender
identity/email comes from the original native user record. Customer matching
uses only current exact saved domains; same-workspace proof gates internal
reminder suggestions. Rich quoted/preformatted sections, escaped mention
copies, bots and forwarded-only text cannot manufacture a self-recipient request.
Thread reply acquisition is separately bounded.

## Microsoft Teams

The server administrator registers the Microsoft OAuth client already described
in [setup](setup.md), with this additional exact redirect URI:

```text
https://your-server.example/api/v1/chat-sources/oauth/callback
```

The dedicated grant requests delegated `User.Read`, `Chat.Read` and
`offline_access`. It never reuses mailbox/calendar tokens or requests chat-write
permissions. Sign-in state, browser binding, PKCE, refresh and authorization
generations use the shared native OAuth lifecycle.

Teams sources require explicit private-access consent. Fixed Graph reads prove
the current `/me` actor, selected/own chats and a complete roster containing
that actor. One-to-one recipient proof requires exactly two observed members;
group requests require original native self mentions outside quoted HTML.
Sender emails come from matching native member IDs, not display names. An
internal request needs observed matching tenant IDs; federation is never
silently treated as one tenant. This workflow covers private/group chats, not
automatic channel crawling.

## Review, scheduling and privacy

Save bounded lookback, conversation/message/thread limits and optional automatic
admission. The persisted scheduler runs independently of the client; pause it
in Reminders and cancel active tasks in Server tasks. Source versions, unique
incarnations, native identity and credential/authorization bindings reject stale
or deleted/recreated source results. API failures never retry through MCP.
Paging, rate limits, unsupported source shapes and per-conversation failures
remain visible. Keeping other verified conversations after a source failure
requires explicit opt-in; bounded paging remains explicit coverage, not an
all-results claim.

Requests are suggestions until reviewed. A customer follow-up must retain its
observed customer/domain and remains Pending. Moving a private/direct source
into shared customer work requires an additional per-message sharing approval.
Private/internal triage is never promoted into customer work. Reviewed private
reminders preserve deletion tombstones and existing user decisions.

The raw cache is pruned on source access or a successful background scan under
the selected 1-90-day retention policy, which must cover its 1-14-day lookback.
Expired messages are excluded from return triage even before pruning. Removing
a source clears its raw cache and schedules.
Reviewed business records/private reminders and content-free suppression
receipts remain; ordinary reconnection cannot recreate an ignored/imported source.
Removing a Slack source does not delete its generic API credential/grants.
Removing a dedicated Teams source does delete its native token.

Opt-in return briefs combine only currently authorized retained native mailbox
and chat cache. The exact local-date window is respected, at most 100 candidates
are considered and at most 15 matching-sender/text groups are shown. Each excerpt
is at most 1,000 UTF-16 characters without broken Unicode. Observations may be
copies or repeated requests; grouping does not claim one original event.
These owner-private snapshots are not general research, customer drafting or
automatic memory context, and do not claim complete live source coverage.

Synthetic transport tests verify real native shapes, OAuth and source policies;
they do not certify a live tenant's permissions or token readiness.
