# Native CRM and reviewed issue publication

These are source-specific workflows, separate from generic API/MCP operations.
Configure your own Salesforce instance origin and supported REST version, or a
GitHub API connection scoped to one repository. Review/allow each operation.
Credentials stay encrypted on the server. No organization role recipe, private
schema, repository or customer default is supplied.

## Native account and team evidence

The CRM dialog can perform an exact native Account name/ID lookup, followed by
the existing explicit candidate application. Company `AnnualRevenue` is never
reclassified as recurring revenue. Native Opportunity queries use only the saved
CRM account ID, prove every `AccountId`, require observed amounts/currencies, and
reject incomplete/oversized pages. The native currency query requires
`CurrencyIsoCode`; single-currency/custom deployments should configure an
authoritative structured snapshot source rather than invent a currency.
Optional paid-seat/tier/segment/metered fields still use reviewed source mappings.

Account-team actions first read the current native credential owner, exact
account memberships and active role choices from the instance description.
Choose an observed role. Assignment requests read-only record access; no user
ID, access escalation or role is inferred from model text. Unassignment requires
one exact native self membership and cannot remove another user or an ambiguous
set. A separate immutable preview/confirmation precedes the exact writing API
approval. After dispatch, fresh native team evidence must confirm the role or
removal before the action is marked completed. Owner-private history and
append-only audit events retain identity/role/outcome evidence.

## Customer plan and feedback issues

Verify a canonical customer account-plan issue on your own selected connection.
The native response must prove the configured repository and exact issue
identity; pull requests and cross-repository results are rejected. Saving this
association is explicit and versioned.

A call can publish only its separate, current, customer-bound call-note
document. Preparation/general/private Career documents are not eligible.
Preview and redact the entire comment before confirmation. Current call,
document, customer, plan and connection versions are rechecked. Identical
confirmed publications are not posted again.

Feedback supports repository-scoped literal-text issue search, observed native
issue-type choices, explicit linking of one observed result, and reviewed issue
creation. Search cannot escape the configured repository through source query
syntax. One search page is not exhaustive duplicate certification. Exact-title
duplicates block creation, source quotes/type remain visible, and the publication
body can be redacted before preview. Native issue types are optional; configuring
`list_issue_types` requires an organization that supports that endpoint.

## Dispatch and uncertainty

Previews are private, expire after ten minutes, and are consumed once only after
the exact transport approval. Source or credential changes block stale dispatch.
No failure retries through MCP, and direct native actions cannot be scheduled.

An interrupted/unconfirmed dispatch stays **unknown**, never success-shaped.
It blocks another equivalent action. Native reconciliation performs reads only:
current team state or a unique exact publication marker/body must prove the
outcome. Publication comments/issues include the preview's unique reconciliation
marker. Search indexing and bounded pages can leave an outcome unknown; the app
does not interpret missing search results as failure or resend a write.
Reconciliation can inspect the original source scope after a local source edit,
but never overwrites newer feedback facts/associations.

Tests use disposable native API fixtures. They do not certify live tenant
permissions, account-team licensing, issue-type support or vendor availability.
