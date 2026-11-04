# Protected Linux deployment and whole-state recovery

The separately launched **local operator console** implements dedicated
Linux/LUKS2 storage admission and full encrypted backup/restore. It is not a
workspace setting, core JSON export or native offline profile. A trusted host
operator can read every owner's data; ordinary users and workspace admins
cannot access these operations or receive database administration credentials.

## Host requirements

Use an operator-provisioned, dedicated LUKS2 mapper with one ext4 filesystem.
The application never formats a device, mounts a filesystem, changes swap,
edits kernel policy or escalates privileges. Prepare and independently recover
the volume through your host's normal storage procedures.

The supported profile requires:

- Linux x64/arm64, root, Node.js 26+, local Docker and Compose 2.24+.
- Fixed installed `/usr/bin/docker`, `/usr/bin/findmnt` and
  `/usr/sbin/cryptsetup`; only `/var/run/docker.sock` is used, never a remote
  Docker context.
- A canonical, root-owned mode-0700 mount, with the exact pinned LUKS UUID and
  mapper, `rw,nodev,nosuid,noexec`, and no nested filesystems.
- No active swap, no configured hibernation resume device, no piped host core
  collector, and zero soft/hard core limits for the operator. Container core
  limits are also zero. Host preparation and kernel/root security remain
  operator responsibilities.
- A different canonical root-owned mode-0700 backup directory outside the live
  tree. Use an independently managed disk/off-host/offline copy to protect
  against loss of the live storage device; a neighboring directory alone is
  not an independent failure boundary.

The probe checks actual mount output, active LUKS2 status, backing LUKS UUID,
kernel device-mapper identity and host memory persistence policy. A directory
name or an operator checkbox is not proof of encryption.

## Build and configure

Build the current source and local server image before deployment:

```sh
npm ci
npm run build
docker build --no-cache -t open-field-engineer-server:local .
```

Separately obtain/verify `postgres:18-bookworm` using your image policy. The
console resolves locally installed image IDs, pins those exact bytes and never
pulls/builds a substitute. Retain the matching application recovery tooling,
migrations and both exact images alongside your protected recovery materials.

Create `/srv/ofe-encrypted/operator.json` inside the already prepared mount,
owned by root with mode 0600. The path must be exactly
`<mountDirectory>/operator.json`; initial account/OAuth secrets must not be left
on unprotected host storage. Example shape, with synthetic placeholders:

```json
{
  "version": 1,
  "storage": {
    "mountDirectory": "/srv/ofe-encrypted",
    "mapperName": "ofe-data",
    "luksUuid": "<actual pinned LUKS UUID>"
  },
  "backupDirectory": "/srv/ofe-encrypted-archives",
  "project": "ofe-production",
  "serverImage": "open-field-engineer-server:local",
  "postgresImage": "postgres:18-bookworm",
  "publicUrl": "https://workbench.example.test",
  "webPort": 4310,
  "consolePort": 6411,
  "bootstrap": {
    "email": "operator@example.test",
    "password": "<independent initial account password, at least 16 characters>"
  },
  "initialEnvironment": {"OFE_TRUST_PROXY": "0"}
}
```

`initialEnvironment` supports the explicitly named OIDC, Google and Microsoft
client configuration fields, not arbitrary host variables, commands or
database URLs. Store model/integration keys through their existing private
server-owned controls. Existing conventional development Compose deployments
remain unprotected until migrated by their trusted operator; no existing data
is silently moved or claimed encrypted.

From a private root terminal with the required host/core policy, run:

```sh
ulimit -c 0
npm run operator -- --config /srv/ofe-encrypted/operator.json
```

Use the printed exact `http://127.0.0.1:6411` URL and one-time terminal token.
For remote administration, use an authenticated SSH tunnel preserving that
loopback host/port. Never expose the console through the public reverse proxy,
container ports, shared terminal logs or ordinary workspace navigation.
The terminal token expires in ten minutes and is single-use; the resulting
HttpOnly/Strict session expires in twenty minutes. Mutations also require
same-origin JSON and session CSRF proof.
Enter the fixed word `token` in the trusted running operator terminal to issue
a new single-use sign-in after expiry, without restarting storage receipts or
business services. No terminal text is executed as a command. An expired
browser session returns to operator sign-in; workspace credentials never
substitute for root-terminal authority.

## Start a protected installation

Review **new protected installation**, then separately review **protected
service start**. Exact versioned previews are short lived and single-use.

The operator creates a fresh encrypted generation with independent PostgreSQL
admin/runtime passwords, master key and Ed25519 receipt key. PostgreSQL uses
UID/GID 999; HTTP/migration use 1000. Their original ownership is preserved by
backups. Migration/admin configuration and the operator private key are never
mounted into the HTTP process. Runtime configuration receives only its own
private read-only file and public read-only storage policy/receipts.

Generated Compose uses read-only container roots, tmpfs scratch, dropped
capabilities, no-new-privileges, no automatic restart/pull and bind mounts that
refuse missing host paths. All PGDATA/WAL/default tablespaces and PostgreSQL
collector logs stay on the encrypted mount. Server files/logs/keys do too.
Docker's separate disk logging is disabled. PostgreSQL has no published port;
normal HTTP is loopback-only for your HTTPS reverse proxy.

The operator must stay running while normal services run. It renews signed
15-second receipts only after real storage checks. Receipts bind the exact
database, installation, generation, launch and server-file root. PostgreSQL
pins the original operator fingerprint; startup rejects missing or mismatched
protection before initializing log/business files. Lost/expired/maintenance
proof fences new transactions, requests and scheduled work without a plaintext
fallback. Repair and explicitly restart through the operator.

Each runtime also holds a database-local lifetime maintenance fence. Migrations
and recovery require its exclusive counterpart. Shutdown drains finite HTTP,
SSE polls, jobs and file operations before releasing it. Root operators remain
trusted; this is not protection against a compromised running kernel/root.

## Full encrypted backup

Review **whole-state encrypted backup** with a strong independent passphrase.
The passphrase is never retained in files, browser storage, logs or metadata.
Record it separately in your approved recovery custody.

Backup fences/stops only verified owned containers, starts only
network-isolated PostgreSQL to inspect the exact installation/schema and
dedicated cluster, then stops it again. PostgreSQL control data must prove
clean shutdown. A live/paused/restarting foreign container retaining the mount
blocks capture; it is not terminated.

The archive streams **all** stopped PostgreSQL files, every server-owned Vault
and private ledger/file, configuration and original keys. Context, original
IDs, private rows, file hashes, lengths, modes and UID/GID are authenticated.
AES-256-GCM and strong scrypt protect the stream; no plaintext archive is
written outside encrypted storage. The production bound is 48 GiB plaintext
and 100,000 records, below the cipher's per-message limit including metadata.
Oversized/special/linked/foreign-owned data and external tablespaces fail
explicitly rather than being omitted.

The catalog lists exact encrypted bytes/digests. Download the encrypted archive
from the authenticated console, and retain its matching `<id>.json` catalog
record for transfer to another operator's backup directory. Independently
check copies and practice restores. The original LUKS header/keys, host
configuration, reverse proxy, software images and native/browser profiles have
separate custody; the archive cannot recreate a lost LUKS key or external app.

Services remain stopped. Starting them is a separate confirmation, not a
backup side effect. Capture covers committed server state, not an unsaved
browser edit or a fact held only by an external service.

## Isolated restore and activation

Prepare a fresh qualifying encrypted target and private operator configuration,
or restore beside an existing generation. Place the selected encrypted
archive/catalog in its private backup directory. Original image IDs,
architecture, PostgreSQL major, public origin and exact migration checksums
must match; no cross-version upgrade or origin remapping is guessed.
`bootstrap` is not required when restoring existing users.

1. Select the exact archive and review the restore plan/digest.
2. Explicitly attest that the original server is fenced and the target
   isolated; the console cannot prove remote source shutdown for you.
3. Enter the independent passphrase and exact confirmation.
4. Review the quarantined result, then separately activate it.
5. Separately review a normal protected service start.

Authentication/decryption, full counts and every file digest must succeed
before a new generation is admitted. Staging is private and encrypted at rest.
Bad keys/bytes/paths/ownership never overwrite an existing generation.
The old generation is retained. Only isolated, unpublished PostgreSQL runs
during quarantine; no model, provider, HTTP server or scheduler starts.

Quarantine keeps saved business data, original user/workspace/record ownership
and integration key context, but deletes sessions/pending OAuth/volatile
approval notifications, expires unconsumed invitations, fails active/queued
jobs, clears approvals/leases, cancels source batches and disables every
schedule/pending admission. Preview approvals are invalidated; dispatched
mailbox/calendar/CRM/issue actions become **unknown**, never retried.
Historical completed results/audits remain. Activation verifies those
conditions and clears only the recovery gate, then stops PostgreSQL again.

Users must sign in again, review memberships/source permissions and manually
renew automation. Existing client auth invalidation clears old in-flight
session results and snapshots before a new workspace mounts. Verify shared
and owner-private data, original credential decryption, files, source scope
and a bounded read/write journey before allowing real traffic/effects.

## Interrupted operator work and limits

The private operation ledger marks admitted/completed/uncertain outcomes.
Restart never replays an old plan, installer, backup or restore. Partial
encrypted files and retained recovery generations need explicit inspection;
no successful empty backup or automatic generation rollback is substituted.
The console drains admitted work on normal shutdown and publishes maintenance;
unexpected loss expires receipts and fences business work.

An exclusive named `control/operator.lock` prevents competing local consoles.
After a crash, verify its exact PID/start identity and that no operator is
active before manually recovering that one lock. Never clear keys, protection
metadata, generations or client trust to bypass an error.

Synthetic tests exercise actual streaming encryption/restore, original file
ownership, real PostgreSQL quarantine/RLS and the production operator UI.
Linux mount/kernel and Docker adapters use isolated fixtures: no real disk,
mount, container deployment or customer tenant is modified by those tests.
They are not a certification of a live Linux host, disaster recovery RPO/RTO,
offsite retention, malicious-root protection or storage sanitization.
