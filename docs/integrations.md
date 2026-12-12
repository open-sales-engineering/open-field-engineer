# API and MCP integrations

API and MCP connections coexist. Routing is **per operation**, not a blanket
preference that disables a whole MCP server.

| Available, explicitly permitted capability | Execution |
| --- | --- |
| Equivalent API and MCP operation, with API-compatible arguments | API |
| API-only operation | API |
| MCP-only operation or an argument variant the API cannot express | MCP |
| Selected API rejects credentials, permissions, rate limits or execution | Explicit failure, never an MCP retry |

A vendor having an API does not prove a particular MCP tool is equivalent.
For arbitrary servers, explicitly pair the real reviewed operation with the
API operation for the **same account/tenant**, preserving argument semantics
and response fields. Do not pair operations just because their names resemble
one another. The app does not infer a tenant or rewrite a request using a model.

Vendor-hosted MCP servers for CRM, documents, mail, work tracking, finance,
meetings, observability and analytics are listed in the
[connector directory](connector-directory.md), including automatic OAuth
client registration and per-service prerequisites.

## Set up an API connection

In **Settings > API integrations**, choose Slack, GitHub, Zendesk, Salesforce or
Generic JSON REST. Supply your trusted backend-reachable API root and your
own credential. Connections start disabled.

Use **Review API operations**, select permitted operations, save, then enable.
Review validates the declared catalog; it does not call the remote API or
prove that a credential has the required vendor scopes. The first execution
still needs exact approval. Changed API definitions or targets require fresh
catalog review and grants.
Changing an endpoint or authentication target also requires re-entering a
stored credential; it is not silently carried to a new destination.

Credentials use the existing server-owned, context-bound encryption. Bearer
tokens, Basic/API-token authentication, dedicated API-key headers and keyless
endpoints are supported. Ordinary users cannot read arbitrary server environment
variables. Administrators may use the existing explicit credential allowlist.
Never put credentials in the URL, operation definitions, arguments or static
JSON body. Values are not returned in configuration responses or previews.

Native Slack/GitHub/Zendesk/Salesforce API connections accept a supplied API/OAuth access
token; they do not implement a new interactive OAuth registration/refresh flow.
Renew an expired token in Settings. Existing MCP registered-client OAuth and
Google/Outlook calendar OAuth/refresh remain separate and unchanged.

## Native catalogs

| Service | Operations |
| --- | --- |
| Slack | Legacy message search, modern real-time context search, channel history, thread replies, channel listing, user lookup and explicitly approved text posting |
| GitHub | Issue listing, one issue, comments, repository-bound literal-text search, observed organization issue types, typed issue creation and commenting |
| Zendesk | Organization ticket listing, one ticket, ticket comments and explicitly scoped search |
| Salesforce | Native credential identity, one bounded query page, active team-role metadata and explicitly confirmed account-team creation/removal |

Salesforce uses the instance origin plus its explicitly selected REST version.
Dedicated native account/opportunity/team workflows derive their own fixed
query grammar and identity proofs. GitHub text search injects the configured
repository and issue-only scope; source text cannot supply query operators.
Organization issue-type metadata is limited to the configured repository's
owner and must be permitted separately. See
[native CRM and reviewed publication](native-account-actions.md).

Slack methods require their actual vendor scopes and token type.
`search_messages` uses the legacy user-token `search:read` method;
`search_context` requires a Slack app with AI features and appropriate
real-time search scopes. A failed method does not automatically invoke a
different API method or MCP tool.

For Zendesk API tokens, choose Basic authentication and use
`your-agent-email/token` as the username, with the token in the encrypted key
field. A bearer OAuth access token is an alternative. The Tickets workspace
can select `list_organization_tickets` directly: use the numeric
`organization_id` argument and the usual `tickets` response array.
Native API reads still verify every returned ticket's organization ID.

Google/Outlook calendars already use native APIs in **My work > Work Week**.
Their existing OAuth, self-only write constraints, persisted previews,
confirmation, conflict checks and uncertain-outcome handling remain intact.
Release Radar feeds also already use direct HTTP. This change does not add
calendar write bypasses or convert dedicated workflows into generic tool calls.

## Pair an MCP operation with API

Keep the MCP connection and its selected tools. Open **API-first pairings** on
its Settings card and choose a permitted MCP operation, the correct API
connection, and an equivalent permitted API operation.

An optional argument map renames MCP fields to API fields. Unmapped names pass
through unchanged. Arguments are not silently dropped. If the full argument
set is incompatible with the API's reviewed schema, that variant remains
MCP-only. An optional response map copies observed API dot-paths into named
output fields, for example `{"tickets":"results"}`. Empty means unchanged JSON.
Missing fields fail explicitly instead of inventing data.

One MCP tool can have multiple ordered API route variants. Exact-match routing
selectors identify its actual operation, for example
`{"method":"get","owner":"your-org","repo":"your-repo"}` for a
repository-bound issue read. Every selector must be present and equal before
being consumed; selector fields cannot also be argument renames. Remaining
arguments are preserved and checked against the selected API schema. A
different method/repository can select another API route or remain MCP-only.
The first compatible route is selected before approval; this is never
failover between API attempts.

Pairings pin the reviewed API target/catalog. Re-pair after changing that target
or catalog; a stale pairing fails before either transport executes. Changing a
selected MCP catalog clears its previous pairings along with its grants.

Execution resolves the actual transport **before** approval. API approval shows
the method, full credential-free URL and JSON body, not a fictional MCP call.
A working API route does not contact MCP or require its credentials/network.
MCP connects and revalidates its live reviewed metadata only when a genuinely
MCP-only operation/variant is selected.

No automatic alternate-transport retry follows an API attempt. In particular,
authentication errors do not bypass vendor permissions, and rate limits do not
shift traffic to MCP. A failed/uncertain write may have persisted externally:
inspect the service before manually retrying. Native tools and generic APIs
still require exact, single-use, task-bound approvals.

## Custom JSON REST operations

Generic connections expose explicitly authored operations, not arbitrary URLs
or unbounded HTTP access requested by a model. Example definition:

```json
[
  {
    "name": "read_record",
    "description": "Read a record by its explicit ID.",
    "method": "GET",
    "path": "/records/{id}",
    "readOnly": true,
    "inputSchema": {
      "type": "object",
      "properties": {
        "id": { "type": "string", "minLength": 1, "maxLength": 200 }
      },
      "required": ["id"],
      "additionalProperties": false
    },
    "bindings": [
      { "argument": "id", "location": "path", "key": "id" }
    ]
  }
]
```

Paths are relative to the configured base URL. Supported methods are GET, POST,
PUT, PATCH and DELETE. Bind every declared argument to a named path parameter,
query parameter or JSON body dot-path. Values are encoded or assigned as JSON,
never evaluated or interpolated as executable templates. An optional `body`
provides static parent objects/arrays for nested assignments. An empty body
binding path replaces the whole JSON body.

Input schemas must be self-contained object JSON Schemas with explicit
properties and `additionalProperties: false`. There are at most 100 operation
definitions and 100 fields per operation. Request previews are capped at 16 KB,
responses at 500 KB and requests at 30 seconds. Redirects and origin/path-prefix
escapes are rejected. There are no automatic pagination, retries, schema URL
fetches, binary uploads, arbitrary headers from arguments or shell execution.
HTTP 204 is represented explicitly as an empty successful HTTP response.

Read-only POST is an operator declaration, not a sandbox guarantee. Only connect
trusted services and definitions; server operators still own network egress.
Generic schemas are not an automatic OpenAPI importer or vendor SDK.

## Workspaces and source privacy

Chat, direct integration jobs, CRM enrichment and private CFP research can use
API operations. Paired calls retain their actual execution identity. CFP
research still excludes local customer/Career/memory context and permits only
declared-read-only sources with checked evidence. CRM still requires observed
structured fields and a separate review/apply step.

Tickets keeps existing MCP mappings and can also use native/custom API directly.
Saved snapshots record the actual API/MCP transport and operation when fetched.
Each snapshot is one bounded approved response, not an exhaustive inventory.
Mappings, snapshots, credentials and task metadata remain owner-private.

Tests use synthetic loopback APIs/MCP servers. No fixture result certifies a
particular live tenant, token, license, feature entitlement or scope.

## Vendor references

- [Slack message search](https://docs.slack.dev/reference/methods/search.messages/)
- [Slack real-time context search](https://docs.slack.dev/reference/methods/assistant.search.context/)
- [GitHub issue APIs](https://docs.github.com/en/rest/issues/issues)
- [Zendesk ticket APIs](https://developer.zendesk.com/api-reference/ticketing/tickets/tickets/)
