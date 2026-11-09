# Troubleshooting

Use the [setup guide](setup.md), [environment reference](environments.md),
[diagnostics](operations-diagnostics.md) and [support policy](../SUPPORT.md).
Record the version/commit, OS/architecture, safe error code and request ID.
Never paste a private environment file, credential, recovery kit, customer record
or complete profile into an issue.

## Development and database startup

Restore with `npm ci`; installation must apply the committed accessibility
compatibility patch and pass `npm audit --audit-level=low`. Do not bypass a failed
patch or force vulnerable dependency versions.

Development uses `.env.development.local`, `ofe_development` and loopback 55433;
production uses its independent profile/database/storage. If a port is busy,
identify its owner and adjust the intended development configuration or use an
explicit isolated native PostgreSQL setup. Do not kill another project's VM,
container runtime or listener, reuse production credentials, or move production
data into dev. A container-runtime/CNI failure is not proof the database is
ready. See [environment isolation](environments.md).

Migrations require the separate privileged migration connection; the HTTP role
must not be a superuser or `BYPASSRLS`. Startup rejects unsafe authority. Check
the selected profile and migration result, not a different environment's health.
For tests, both database URLs must identify the documented isolated loopback
setup; generated `ofe_test_*` databases are disposable, ordinary data is not.

## Client connection and authentication

The desktop contains no backend. Start/configure the separate server and verify
its selected public origin. A packaged client defaults to loopback 4310; named
development launchers use Vite 5173 and its development backend.
Remote servers require HTTPS. A recovery/retry page is not evidence that a
server session, model or integration is available.

Use the generated bootstrap password locally. Bootstrap never resets an existing
user. Check invitations and explicit SSO linking rather than assuming matching
email addresses establish ownership. API/MCP authorization failures are not a
reason to retry through another transport or grant arbitrary environment access.

## Native updates and recovery

**Unconfigured:** obtain an independently approved publisher policy/root through
the trusted bootstrap process. Never download a replacement root from the mirror.
Unsigned preview development updates are a separate explicit TUF policy, not an
OS-signature bypass for production.

**Expired/rolled-back metadata or clock:** correct the clock or contact the
trusted publisher/operator. Preserve cached trust versions; clearing them would
remove rollback protection.

**Storage/space/permissions:** use the explicitly selected private writable
cache and user-owned unchanged application parent. Preserve profiles and the
old app. No fallback directory or elevation is attempted. Close only the client
you own; other profile processes are never terminated by the updater.

**Interrupted/failed restart:** inspect the original profile's retained journal
and exact app copies. The new app must acknowledge healthy bundled startup;
server availability is separate. A running unacknowledged client is not killed
or overwritten. Close it deliberately and use explicit recovery from the
original profile/origin. If the normal application path is absent, use the
retained exact runtime recorded in the journal and the
[documented recovery command](native-signed-updates.md).
Do not delete the backup, manually rename unknown copies over each other,
reset trusted metadata or blindly replay installation.

## Logs and support exports

Server logs default to the selected environment's data base; native logs use
the writable per-user profile, never a signed app bundle. The fixed live stream
is `app.log`. UTC-day and encoded-byte rotation, strict-cutoff 30-day retention
and bounded queues apply to all coordinated writers, including the updater
helper. Native directory/limit preferences take effect at the next launch.

An explicit bad/unwritable directory is an error, not permission to fall back
to `/tmp`. Preserve corrupt/current-format history and ownership/lock files
until the operator inspects them. A later successful append does not silently
clear degraded status. Use the explicit recheck and scoped source-safe export;
see [logging settings and failure codes](operations-diagnostics.md).

## Uninstall and retained data

Quit the intended client and finish/recover any active installation before
removing its application bundle/directory. Uninstalling the thin client does
not stop server jobs, delete PostgreSQL, revoke external OAuth grants or remove
server credentials.

Native profiles/logs/cache live under Electron's per-user configuration base
(or the explicit `OFE_CLIENT_PROFILE_DIR`). Development's profile is separate.
Encrypted offline snapshots and recovery kits need a deliberate retention
decision; never delete all application-support folders as an installer cleanup.

Stop only this project's unused development database with
`npm run dev:database:stop`; its volume remains. Do not use global pruning,
blanket volume deletion or another project's runtime shutdown. Back up coherent
database, file and encryption-key state before an intentional server-data removal.
Deauthorize external grants at their provider when required; local disconnect
does not claim remote revocation.
