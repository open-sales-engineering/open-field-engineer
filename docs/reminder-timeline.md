# Private reminder bulk actions and workflow timeline

Bulk complete, clear-completed and reset actions affect only the owner's private
queue. Source tombstones survive ordinary clearing/reset. Re-enabling recapture
requires an explicit separate checkbox and resets only that owner's reviewed
reminder/issue-source suggestions.

Workflow schedules persist interval, initial delay and one-shot/recurring mode.
The private heartbeat timeline orders admissions consistently with its
keyboard-accessible move controls. Pausing stops future admission; cancelling
an already running task remains a separate Server tasks action.

One-shot schedules pause after admission. Missed runs still use persisted request
identities and coalesce rather than replaying catch-up storms. Fresh source/tool
approval and owner/workspace validation remain required. A schedule is not
permission to retry ambiguous external writes.
