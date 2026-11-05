# Multi-source reminder admission

The same native queue also backs explicitly selected
[private live return reviews](live-return-sources.md). Those batches retain their
exact parent job, native authorization generations and child cancellation/replay
guards. Standalone reminder batches remain independent and keep their existing
approval/review boundaries.

Open **Source discovery > Multi-source reminder admission and diagnostics**.
Select up to ten owned native chat, mailbox, GitHub work or explicitly reviewed
`reminder`/`issue-work` profiles. Native sources keep their saved read budgets and
grants; the 1-14-day batch lookback applies to mapped profiles only.

The coordinator validates each selected source and persists ordered one-shot
admissions atomically. It uses real existing domain workflows, not generic
connector menus or model-generated source substitutes. Without partial-source
opt-in, one unavailable source blocks the whole batch before any source is
scheduled. With opt-in, available sources run while every blocked outcome remains
visible. Zero admitted sources is Blocked, never an empty success.

## Authority and outcomes

- Native identity, privacy, source versions/incarnations and credentials are
  revalidated by each domain task.
- Mapped API/MCP reads still require exact approvals on their actual source-job
  IDs. The batch cannot grant, auto-approve, change purpose or substitute a
  writing operation. API-first pairings and MCP-only sources remain intact.
- Collected original requests remain private review suggestions. A batch does
  not accept a follow-up or bypass private-to-customer sharing consent.
  Configured native issue-work reminder behavior is unchanged.
- Each source shows its own queued/running/approval/completed/failed/blocked
  state, partial upstream coverage and diagnostic messages. Completed means
  that bounded task completed, not complete upstream coverage.

Use **Reload collected review suggestions** after collection. This is explicit
so background completion cannot remount a native source editor and discard an
unsaved policy.

## Durability, duplicates and cancellation

Batch IDs are idempotent for the exact selection. After an uncertain HTTP
response, retry the unchanged selection; use a fresh identity only for new work.
A second batch does not duplicate a still-active source/version admission.

Source tasks use the existing private scheduler, stable pending run IDs,
three-active-task limit and recovery rules. Capacity contention waits one minute
before admission is tried again; it does not dispatch a second external
transport. Other admission errors pause that one-shot source rather than
silently replaying it.

Batch cancellation pauses future source schedules and durably sets cancellation
requests on active tasks, including claimed-but-not-yet-recorded admissions.
An immutable batch/task binding is checked inside job admission, preventing a
cancelled source from being replayed or replaced through a direct task request.
Earlier source-verified private results remain available. No external
communication was sent or needs to be undone.

Source choices, batch history, exact approvals and cancellation stay
owner/workspace-scoped. Synthetic multi-source fixtures validate these
boundaries; they do not prove live vendor permissions or complete tenant data.
