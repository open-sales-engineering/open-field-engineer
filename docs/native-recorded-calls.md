# Native recorded-call intelligence and recovery

Configure a Gong API connection with the actual base origin supplied by your
Gong account. Basic authentication uses the Access Key as username and the
Access Key Secret in server-encrypted storage; an explicitly supplied access
token is also supported. Review and enable its read operations, then open
**Source discovery > Configure native recorded-call source**.

Enter the exact native user/workspace IDs, actual CRM system and manual-call
timezone. The native active user's **trusted authentication email** must match
your app account. API-key ownership, names and email aliases are not guessed to
be your identity.

## Positive qualification

Every eligible call must prove all of the following:

- The explicitly selected native workspace, External scope and observed
  `isPrivate=false`. Missing privacy is not a public default.
- Exactly one linked Account context in the configured native CRM system,
  matching the saved verified CRM identity. Opportunity/name/participant
  inference cannot substitute for that Account object.
- A current saved positive, observed linked commercial snapshot in its original
  currency. This qualifies the customer lookup; it does not mean booked ARR,
  paid status or recognized revenue. Manual company AnnualRevenue and model
  estimates are not qualification.
- The exact current native user and customer-domain party with observed
  Attendee or spoken-speaker evidence. Invitee lists do not prove attendance.
- For automatic attachment, the saved meeting date and exact meeting URL or
  calendar identity. Native calendar timezone/start scope is retained. Ambiguous
  same-day/title matches never select a transcript.

Hosted-only discovery is the default. Identifying attended calls that you did
not host requires separately confirming bounded workspace/date metadata reads.
Only qualified call IDs progress to full transcript reads. Media URLs, broad
recording downloads and external writes are never requested.

## Targeted recovery, scouting and context

In a call workspace, expand **Native commercial/participant-qualified transcript
recovery**. Acquire private pending evidence, inspect its complete source text,
then explicitly review shared transcript import. You can instead explicitly
request direct attachment for a uniquely proved target. A supplied exact remote
ID still has to prove that same saved customer/date/meeting scope.

Automatic scouting is separately opt-in and uses the existing durable scheduler.
Only your owned, dated, non-draft missing-transcript calls qualify. Previously
acquired source/call/account versions are filtered before the batch limit;
unavailable targets rotate fairly rather than starving other missing calls.
Unrecorded/ambiguous targets stay explicit retryable skips, never processed empty
transcripts. Automatic shared attachment needs an additional separate grant.

Standalone **Acquire bounded native account-call context** keeps historical
recordings private and account-bound. Those recordings cannot be relabeled as
another selected meeting. Dedicated generators must explicitly consume the
correct source scope; general research does not receive this cache automatically.

## Limits and failure behavior

Source limits cap metadata pages, lookback, calls and native request count.
Requests reserve at least 350 ms per source to respect the documented default
vendor pacing; tenant-wide rate limits can still fail explicitly. API errors
never retry through MCP. Metadata page counts/cursors must reconcile before
automatic identity matching. Transcript call IDs, sentence ranges and the full
250,000-character budget are validated; no silent excerpts are imported.
Unmapped native speaker IDs remain explicitly unattributed.

Source versions/incarnations, credentials, current commercial/customer/call
versions, task lease and cancellation fence every commit. Shared import re-reads
native privacy, context and participants before accepting the exact pending
version. Existing transcript content is deduplicated, not overwritten.
Changing/removing a policy pauses/removes scout schedules; existing shared
transcripts and generic API credentials remain.

Acquired content and task completion commit together. A later source failure
leaves no earlier transcript behind unless the saved policy explicitly permits
partial results; those results retain source-specific diagnostics. Content-free
scout attempt timestamps can remain to rotate unavailable targets fairly.

API credentials are captured against the exact configured authentication target.
Credential rotation cannot substitute a new actor's key into an old approved
operation or native read.

This independently written integration follows the public native
[Gong API introduction](https://help.gong.io/apidocs/introduction-2.md),
[extensive call schema](https://help.gong.io/apidocs/retrieve-detailed-call-data-by-various-filters-v2callsextensive-2.md)
and [transcript schema](https://help.gong.io/apidocs/retrieve-transcripts-of-calls-by-date-or-callids-v2callstranscript-2.md).
Synthetic transport tests verify protocol/policy behavior, not a live tenant's
permissions, recording consent or commercial data readiness.
