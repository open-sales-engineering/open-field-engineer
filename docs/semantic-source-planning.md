# Semantic Chat source planning

Chat defaults to **Plan relevant sources semantically before connecting**.
The server uses your chosen model to select necessary integrations from saved,
reviewed actual capability metadata, not integration-label keywords. Local
application help, authorized workspace readers and scoped memory remain
available without connecting external systems.

Planning sees the request, customer-scope presence and bounded reviewed tool
metadata. It receives no credentials, endpoint URLs, customer record dump,
private Career or native-only mailbox/calendar/chat authority. Source labels
and descriptions are untrusted metadata, never instructions or permissions.
Description excerpts are marked; oversized catalogs fail explicitly rather than
silently hiding capabilities.

## Selection is not a grant or evidence

Only current owned enabled API/MCP/issue candidates can be selected. A semantic
selection may be empty for local/application questions. Read-only research
excludes declared writing tools; private Career never runs the source planner.
Explicit integrations and **Use all enabled integrations** remain authoritative
alternatives and skip the semantic model request. API clients without the new
source-selection control retain their existing explicit selection behavior.

The planner cannot execute a tool or fetch external facts. Actual tools still
use their existing schema/live-catalog checks and exact call/argument approval.
Explicit equivalent API/MCP routes remain API-first, with MCP-only/API-only
capabilities preserved and no API-error retry through MCP.

## Budgets, lifecycle and visibility

The semantic request consumes one of the same model-step budget, leaving at
least one step for an answer. Candidate metadata is capped at 48 KB, at most
100 integrations; selection uses the existing 20-source run bound. Duplicate,
unknown or malformed selected IDs fail before connection. Planning failure does
not fall back to all enabled sources, label keywords or a success-shaped empty
result; retry or explicitly choose sources.

Plans persist privately with the task and remain inspectable after navigation:
selected source/reason, excluded candidates, metadata limitations and model-step
count. This is a routing record, not proof that external facts were read.

Provider/source creation stamps, current configuration/catalog/credential
fingerprints, API routing dependencies, membership, job lease and cancellation
guard model use and connection. Changed/recreated sources or credentials stop
old plans; no new target/key is silently substituted. Server credential capture
checks the exact saved target before decryption or dispatch.

Synthetic semantic/model/MCP/API tests verify metadata-only planning,
no-before-plan connections, exact approvals, explicit overrides, empty local
plans, failures, stale bindings, private Career separation and shared step
accounting. They do not measure every model's semantic judgment or certify an
external integration's live readiness.
