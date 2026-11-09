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

The server and desktop share the same Node-only logging primitive. Each logical
stream has one fixed live `app.log`; its structured content is JSON lines, not
an additional live JSONL file. Rotation happens before a UTC calendar-day change
or an append that would exceed the encoded-byte cap, including the newline.
Equality with the cap is allowed. Archives include the last-record UTC timestamp,
a persistent sequence and a random identifier, so several rotations cannot
overwrite one another. Restarting after a missed day rotates yesterday's live
file before a fresh append.

The approved default cap remains **1,048,576 bytes**. Inactive archives are retained
for **30 days** by default. Only archives whose validated last-record timestamp is
strictly older than the cutoff are deleted; the exact cutoff is retained.
Touching filesystem mtimes does not extend retention. Cleanup runs at startup,
after rotation and on a UTC-midnight timer even without new events. A stopped
app enforces overdue retention on its next start. An explicit file-count limit
can shorten history further; the old implicit five-file policy is no longer
the default.

Rotation is not complete historical coverage or a non-repudiation/security-audit
guarantee. No external logging service or tracking script is added.

## Storage and failure behavior

Server logs default to `OFE_DATA_DIR/logs`. Relative overrides resolve against
the resolved `OFE_DATA_DIR`, never the launch directory. Native defaults use
the selected Electron user-data profile plus `logs`, not the read-only app bundle,
`/Applications`, a system program directory or the chosen Markdown folder.
Relative native overrides resolve against that same profile.

| Operator setting | Default | Accepted values |
| --- | --- | --- |
| `OFE_LOG_DIR` | `OFE_DATA_DIR/logs` | Dedicated private directory; absolute or relative to the data base |
| `OFE_LOG_MAX_BYTES` | `1048576` | Whole bytes from `256` to `5242880` |
| `OFE_LOG_RETENTION_DAYS` | `30` | Whole days from `1` to `365` |
| `OFE_LOG_MAX_QUEUED_RECORDS` | `256` | From `1` to `1024` pending operations |
| `OFE_LOG_FILE_LIMIT` | Unset | Optional explicit limit of `2` to `10` files including the live file |

Use the corresponding `OFE_CLIENT_LOG_*` names for native overrides. Named
`desktop`/`desktop:dev` launchers read these only from the selected environment
profile, not inherited settings belonging to another environment. Packaged
clients also accept their process environment. Explicit overrides are validated
and honored exactly; an empty/invalid/unwritable override never falls back to
home, a temporary folder or another profile.

Native Settings > **Native tray, startup and logging** stores the local directory,
cap and retention with the existing versioned, explicitly confirmed preferences.
Logging changes apply on the next launch, after the current writer flushes and
closes. Explicit operator environment overrides take precedence. Server paths
remain operator-only configuration; ordinary users cannot change server paths
or read environment variables through HTTP/model tools. Operations displays the
effective cap, retention, timezone and last-observed file count without exposing
server paths.

All producers of a stream share a bounded in-process queue and a private
cross-process writer lock. Appends, rotation, maintenance and exports hold that
same lock. Registered active producers must agree on configuration. A dead
process's unchanged lock can be recovered; live or unverifiable owners are
preserved and fail with an actionable bounded timeout. Coordination metadata
must remain alongside the logs. Stop all older-version producers before the
one-time validated `events*.jsonl` migration; history is preserved as `.log`
archives, not silently abandoned. Current-format logs with lost ownership
metadata require operator inspection, not an automatic ownership reset.

Directories/files are private and non-linked. Startup validates complete
existing records. Retention never sweeps unrelated files, directories or
symlink targets. The inventory is bounded to 10,000 recognized archives; exceeding
that budget is an explicit operator error, not permission to delete unknown files.

Filesystem/rotation/inspection failures surface as `OFE_LOG_*` errors,
source-safe stderr and degraded runtime status. An empty successful download
never substitutes for failed inspection. A later successful append alone does
not erase degradation. Repair storage, then run the explicit integrity and
writability check. Failure counters are per runtime and remain visible after a
successful check. No automatic repair deletes malformed history.

Queue overflow and an individual complete record larger than the chosen cap
are explicitly rejected, never silently dropped or truncated. Very small caps
may reject otherwise valid scoped error metadata; keep the default unless an
operator has sized the stream deliberately. UTF-8 byte lengths, not character
counts, determine the cap. Unknown fields, including raw messages and multibyte
secret payloads, are rejected before serialization. Corrupt live logs are not
appended to. A failed rotation preserves the old complete file. Failed archive
deletions remain visible while independent eligible cleanup continues.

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
