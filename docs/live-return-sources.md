# Live multi-source return reviews

Select **Return-window brief**, its dates/timezone, then expand **Acquire live
sources for this private return review**. Choose up to four owned native
Slack/Teams, Gmail/Outlook or GitHub responsibility sources and up to three
configured public release feeds. Confirm that exact selection. Changing the
selection or partial policy clears confirmation. With no selection, existing
recorded/cache-only review remains available.

The server actually acquires the selected sources before compiling the brief.
Private messages require their existing native identity/privacy/read grants
and additional private-triage consent. Public feeds retain their exact selected
version and URL, redirect refusal and format/budget checks. No generic connector,
provider, repository or company source is enabled implicitly.

## Real durable coordination

Native work scans use ordered one-shot child tasks in the existing source
admission queue. The parent is counted in the three-active-task owner limit;
additional sources wait and drain rather than starting extra work. Parent,
batch, schedule, child task, scope and outcome persist in PostgreSQL. The complete
return acquisition is bounded to fifteen minutes.

The exact native source policy, source incarnation and current authorization
generation are pinned into admission. Source/API failures never retry through
another transport. Scanning does not auto-accept customer follow-up suggestions,
share private messages, send communications, create calls or authorize writes.
Source-specific reminder/reply behavior retains its separately saved policy.

Cancelling the parent atomically pauses queued sources and cancels active
children. Child admission also requires the original live parent, so an old
request cannot be replayed after its parent is completed, cancelled or
interrupted. Reconciliation stops interrupted-parent authority rather than
silently resuming orphaned source tasks.

## Honest window and partial coverage

Collectors retain their own lookback, page, conversation, message and retention
limits. A requested 90-day review does not widen a seven-day native source grant
or resurrect deliberately removed private messages. Each source reports its
actual bounds and outcomes. Native GitHub work is the current observed
responsibility/CI queue, not complete historical change coverage.

Publication instants and message windows use the selected IANA timezone.
Only successfully acquired selected message/feed sources are treated as live.
Unselected or failed-source old cache is not substituted. Private triage stays
bounded to its original sender/copy-safe owner-private grouping rules and never
enters general Chat or customer drafting.

Source failure or upstream partial coverage stops the brief by default.
Explicit partial admission keeps successful selected sources with per-source
diagnostics and a durable warning. If every selected source fails or is blocked,
the task fails rather than falling back to successful recorded-only output.
Completed source reads can remain legitimate private/public cache artifacts
when a later summary/feed step fails; that is not a completed return brief.

Saved return reports include source-batch identity and source-specific sections.
[Live account baselines](live-account-baselines.md) and their actual observation
endpoints remain separate from the message/release date window.

The native/model/feed tests use synthetic sources only. They exercise real queue
draining, source reads, publication filtering, private triage, authorization
changes, cancellation, interrupted-worker recovery and replay rejection, not live
tenant readiness or exhaustive source history.
