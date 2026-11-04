# Runtime diagnostics and rotating logs

Settings > **Client and server operations** provides a real server/database
check, runtime/retention status, source-safe diagnostic and rotating-log downloads,
exact request-ID filtering and an explicitly confirmed recovery check.

Logs contain only allowlisted event/error categories, stable codes, timestamps,
runtime/correlation/job IDs and private owner/workspace scope. They never store
prompts, customer/source text, labels, endpoint URLs, credentials, exception
messages, stack traces or native filesystem paths. Ordinary users can export
only their own admitted workspace metadata plus non-sensitive unscoped runtime
lifecycle events. Pre-admission anonymous failures require trusted operator
inspection. The full filesystem log remains an operator trust boundary.

The server and desktop use the same Node-only logging primitive. Each writer
serializes append/rotation/export, retains five files of at most 1,048,576 bytes,
validates complete JSON-line records and rejects linked, public, replaced,
oversized or corrupt storage. Rotation is bounded retention, not complete
historical coverage or a non-repudiation/security-audit guarantee. No external
logging service or tracking script is added.

## Storage and failure behavior

Server logs default to `OFE_DATA_DIR/logs`; an operator may set `OFE_LOG_DIR`.
Use one writer per dedicated private log directory. Multiple API processes must
use distinct log directories even when sharing PostgreSQL and business storage.
Native logs live inside the selected Electron user-data profile, never a user's
chosen Markdown folder. Directories/files use private permissions; startup
validates existing records rather than silently accepting a corrupt old file.

Filesystem/rotation/inspection failures surface as `OFE_LOG_*` errors,
source-safe stderr and degraded runtime status. An empty successful download
never substitutes for failed inspection. A later successful append alone does
not erase degradation. Repair storage, then run the explicit integrity and
writability check. Failure counters are per runtime and remain visible after a
successful check. No automatic repair deletes malformed history.

The normal diagnostic JSON includes app/runtime versions, platform/architecture,
uptime, approximate process RSS, retention/health and the current user's most
recent task-state counts. It excludes environment values, server paths,
authentication data and source configuration. On native clients, the rotating
download also includes the actual native runtime and scoped native failures.
If native collection fails, the combined export stops explicitly rather than
quietly omitting it.

## Correlation and recovery

API failures retain the `X-Request-Id`/response request ID. Task failures use
their durable task ID as a correlation ID. Native failures also return a new
request ID. These IDs correlate metadata without copying sensitive source
content. A filter cannot select a peer's scope or request arbitrary log paths.

The recovery action marks only exact expired owned task leases interrupted,
cancels their dependent source authority and checks log integrity/writability.
Its count comes from the actual updated rows, not a before/after progress
estimate. It never launches queued work, retries provider calls or replays an
uncertain external action. Normal independently authorized scheduler admission
is unchanged. Storage/database/service restart still requires the operator.

The HTTP database role stays RLS-restricted and receives no migration/admin
credentials. This support workflow is not whole-server backup/restore or device
passphrase recovery. Those have separate trust boundaries.

API: `GET /api/v1/operations`, `GET /api/v1/operations/logs` with optional exact
`requestId`/bounded `limit`, and confirmed
`POST /api/v1/operations/recoveries`. Native inspection uses the same fixed
main-frame/actual-session bridge admission as native files.
