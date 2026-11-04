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

Imported calendar source/customer associations cannot be silently reassigned.
Transcripts and follow-ups remain separate workflows. Calendar inventory does
not claim unattended transcript scouting, mailbox access, invitation responses
or automatic next-week acknowledgments. Synthetic fixtures validate protocol
and persistence behavior, not live external tenant consent.
