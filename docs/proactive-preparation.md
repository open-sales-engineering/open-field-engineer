# Proactive calendar-led preparation

Import native calendar meetings through the existing reviewed customer meeting
inventory first. In **Engagements**, configure **Proactive calendar-led
preparation** for one saved customer, an owned model and explicitly selected
connected calendars. Enable the policy and confirm its bounded native reads and
automatic customer-shared briefing output. There are no organization, calendar,
customer or provider defaults.

The managed durable scout checks a one-hour to seven-day lead window. It can
admit at most three new preparation tasks per batch. Only owned, scheduled,
previously reviewed native-imported calls qualify. The current native owner,
stable meeting identity, title, exact start/end and sole positive customer-domain
match must agree with the reviewed call/source link. Invitations are preparation
context, not proof of attendance. Unknown or changed meetings require review.

No customer/call is created, existing prep is never overwritten, and a call that
has started cannot receive late automatic preparation. Earlier admissions are
filtered before the batch limit so one queued/failed meeting cannot starve the
next eligible call.

## Real durable tasks, not a calendar menu

The scout atomically saves deduplicated one-shot preparation admissions through
the normal scheduler. Each admission is claimed by exactly one immutable task;
arbitrary request substitution and same-admission replay with a new run ID are
rejected. Capacity contention waits rather than starting extra tasks.

Each child uses the ordinary model/preparation/Vault workflow to produce and
project an actual linked Markdown briefing. Its
[external source plan](generation-sources.md) is optional and separately confirmed.
Generic API/MCP profile reads still require fresh exact approvals. No unattended
approval or API-to-MCP retry is introduced.

The scout finishing means admissions were saved, not that every briefing is
ready. Reload per-meeting outcomes or inspect Server tasks for actual queued,
running, awaiting approval, completed or failed children.

## Changes, cancellation and recovery

Policy incarnations/versions, current membership, model/credential fingerprint,
calendar authorization generation, exact saved customer/call hashes and task
leases guard admission and publication. Native meeting/owner data is re-read
before model work and again before publication. A changed/cancelled native event
cannot publish a late result. The preparation document and call attachment
commit together before file projection.

Editing/pausing/removing a policy cancels its old active children and pauses
queued admissions. Existing authorized briefings remain. Changing a model,
native sign-in or source policy requires explicit policy renewal. Review current
evidence and renew to retry a failed admission; it is not blindly repeated.

Calendar source failure stops acquisition by default. Explicit partial calendar
admission preserves verified other-calendar observations with diagnostics. If
every selected calendar fails, the scout fails rather than reporting empty
success. Child source failures retain the separate generation-source policy.

Synthetic native/model tests exercise the real calendar import, scheduler,
immutable task gate and document publication. They do not establish live tenant
permissions, future meeting attendance or the correctness of generated advice.
