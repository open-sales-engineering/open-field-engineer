# Calendar-backed work and call discovery

Work Week provides a seven-day time grid with overlap lanes. Dragging or
keyboard-accessible local editing changes only the private cached placement.
Local hide/restore, busy corrections and day-off classifications never change
the provider's event or invitation response.

Corrections are versioned and bound to the original event hash. Native refresh
retains stable event IDs and local corrections. Changed source events require
review instead of overwriting a stale correction. Ambiguous/nonexistent
daylight-saving drag targets fail explicitly; the editor accepts an exact UTC
time. Out-of-office all-day metadata contributes to weekday/day-off availability.

Week/timezone changes invalidate in-flight presentation responses. Native sync
generations prevent older syncs from overwriting newer cache results, and
authorization generations invalidate results/previews after reconnecting.
Pagination cannot change the owner-scoped API path. Focus-block confirmation
still checks fresh provider conflicts, not locally corrected availability.

## Customer meeting inventory

**Engagements > Calendar-first customer meeting inventory** submits a durable
native-calendar task for the selected week/timezone. No model or generic
connector is required. Read permissions are granted through the user's existing
Google/Outlook connection.

Observed external participant domains and exact customer names/aliases produce
review choices. Unknown business domains can create a draft customer only after
the user supplies an explicit name and confirms the observed domain. Personal
email providers and the calendar owner's domain are not guessed as companies.
Multiple observed customer matches require an explicit selection.

Import creates a real, customer-bound call with original times, duration,
participants and immutable source identity. Review call type/topic before
applying. Same-customer/day duplication is blocked unless explicitly allowed;
the same source meeting cannot be imported twice. Changed or disconnected
sources block stale previews.

Topic review uses active workspace topics from
[company configuration](company-configuration.md). Title-based suggestions are
hints, not assignments; choose a current topic or **No topic** explicitly.
Import checks the selected topic's version and active state. Future renames or
retirement do not rewrite the imported call's original label.

Imported calendar source/customer associations cannot be silently reassigned.
Transcripts and follow-ups remain separate workflows. Calendar inventory does
not claim unattended transcript scouting or mailbox access. Synthetic fixtures
validate protocol and persistence behavior, not live external tenant consent.

## Confirmed native invitation responses

Synced native invitation records expose a separate Accept/Tentative/Decline
workflow. Preview proves the actual native owner, one self attendee, organizer,
event version and time. Own-organizer, cancelled, ambiguous or stale invitations
cannot be answered. Read-only calendar scope cannot dispatch a response.

Confirmation displays the exact response, optional comment and whether the
provider will notify the observed organizer. It consumes one private expiring
preview and never changes meeting time or another attendee. Google uses
participant-only `attendeesOmitted` updates with the source ETag; Graph uses
its self-event response endpoints. Native reads must prove the requested
response; declined records no longer count as busy.

Interrupted/unconfirmed results remain uncertain and cannot be replayed.
Declines can disappear from a provider's visible calendar, so the owner can
record an explicit provider-verified observation in private history. This does
not send another response. Authorization/disconnection changes invalidate
pending previews; response completion cannot reload a superseded UI week.

## Automatic next-week analysis

Analyze the next Monday-Sunday week, or explicitly analyze the selected Monday
in the chosen IANA timezone. Native records, private local corrections, observed
overlaps and focus gaps produce a private versioned availability report.
Overlapping busy minutes are merged and clipped to the exact week; observed
duplicate meeting identities do not create false conflict pairs. This is not
proof of attendance, completed work or customer commitments.

Optional private scheduling checks hourly after the configured local weekday
and due hour, coalescing missed intervals and admitting one saved report per
target week. It uses existing native OAuth reads, no model/generic tool or
calendar write. Acknowledgement is explicit and versioned; unchanged reports
retain acknowledgement while changed availability needs review again.

## Explicit alternate calendar source

Work Week can read a reviewed API/MCP meeting profile without native calendars.
Create a meeting source in Source discovery with observed ID/title/start/end/
participants fields and the desired derived window arguments. Do not bind a
customer/call override. Every admitted meeting must explicitly include the
authenticated user's email; owner aliases are not guessed.

Select that source and week explicitly. API-first pairings resolve before the
exact job/call approval. Native/API errors never trigger automatic failover to
MCP or another source. Target/catalog/version checks, scope generations and
durable cancellation protect its private cached result.

Alternate results are read-only timed-meeting availability, not native owner or
attendance proof, and do not synthesize native connection identities, invites,
focus writes or guest responses. An empty bounded result is not proof of complete
availability. Native-calendar planning/actions remain separately labelled and
use their own fresh authorization/conflict checks.
