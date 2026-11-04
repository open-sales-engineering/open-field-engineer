# Server-owned Note Vault management

Notes can be archived/restored as processed records. Archived notes stay saved
but are excluded from the active list until explicitly included. This is a
logical archive, not permission to move arbitrary files on the desktop.

Document-link management attaches, relinks or detaches one call-note or
preparation slot. Slots remain independent; call/document versions and customer
scope are checked before mutation. A linked document cannot silently change
customer scope.

Deleting a saved document clears matching call links, advances source versions
and tombstones its path. The server Markdown file remains available for operator
recovery and cannot be silently re-imported by ordinary sync.

Background Vault synchronization uses a private persisted `vault-sync` schedule,
no model and no arbitrary filesystem tool. It runs within the authorized
workspace server folder. Each file commit respects cancellation/leases and
external-edit conflicts; earlier per-file commits remain explicit if a later
file fails.

Conservative automatic call-note binding recognizes
`call-notes/<call-uuid>.md` or
`call-notes/<customer-uuid>/<YYYY-MM-DD>.md`. The second form requires exactly one
same-customer/day call. Ambiguous matches or existing different note links fail
for explicit review. No fuzzy customer/date guessing or fictional calls are
created.

Native folder selection/editor launching and unattended AI action-item/feedback
extraction are separate capabilities, not implied by folder synchronization.
