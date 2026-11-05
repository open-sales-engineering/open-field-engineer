# Live native account baselines and changes

Daily briefs can acquire actual current native Salesforce observations and compare
them with an earlier observed baseline. This is separate from the existing
manual/recorded account snapshots. Configure a **Live native account baseline**
source in Daily briefs using your owned enabled Salesforce API connection and
at most five customers already verified against exact Account IDs on it.

The separate fixed read grant covers native credential-owner identity, exact
Account existence, and bounded Opportunity parent/amount/stage/currency reads.
Saving verifies and displays the actual credential owner and organization;
it does not guess that person's identity from your app email. Generic tools,
shared CRM updates and external writes receive no grant. API failures never
retry through MCP.

## What the metric means

The metric is the sum of observed open/won linked Opportunity values per native
currency, using the existing commercial source policy. It is not company
AnnualRevenue, paid status, booked ARR, recognized revenue or a model estimate.
Every Opportunity must prove its exact Account parent. Amount, native currency
and closed/won flags must be observed and valid. Missing currency/amount,
inconsistent flags and incomplete/over-budget pages fail explicitly.

Each account query is bounded to 200 complete results. Sources have at most five
distinct saved/native customer pins. Accounts are acquired sequentially, not in
one upstream transaction; the observation records its actual acquisition time
and coverage. Original normalized Opportunity proofs and hashes remain in the
owner-private server record, not general Chat or shared customer fields.

## Take a real baseline before leave

Choose **Capture actual live native baseline** before leave or another review
period. Later select that source and earlier observation in a return brief.
The daily run acquires a new current observation and ranks comparable native
account/currency changes by absolute numeric delta. No currency conversion or
cross-currency monetary aggregation is performed.

Actual account observation endpoints are separate from the message/release
date window. A baseline acquired after the requested window begins cannot
describe earlier unavailable values. The report states that limitation; it
never backdates current data or claims complete intervening change history.
On first use, capture starts the observed history going forward.

Only the same original source generation, native actor/organization, API
identity, metric and saved/native Account relationship are comparable.
An absent previous/current currency is unknown, never a zero or an inferred
exchange rate. An explicitly observed currency whose available Opportunities
are all lost can have a verified zero. An empty result with no observed currency
does not manufacture values for prior currencies.

## Ownership and changes

Sources and observations are owner-private under workspace RLS. A current
member, original source/configuration/credential, exact customer versions and
live job lease/cancellation fence each read and commit. Changed keys, native
actors, customer pins and source generations require explicit renewal or
reacquisition. Shared recorded pipeline/customer values are not rewritten.

The panel shows the latest 200 observations and details for the latest five per
source; selected stored baseline IDs are resolved explicitly. Deleting a source
also deletes its private observation history. Previously saved private daily
snapshots retain their historical reviewed output.

Live source observations can remain as valid private read artifacts if a later
daily-summary step fails or is cancelled. They are labeled by their actual
capture time, not falsely reported as a successful completed daily brief.

Synthetic native tests verify these contracts and both source endpoints. They
do not certify an external tenant's access, currency setup, valuation semantics
or source-history completeness.
