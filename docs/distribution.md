# Desktop distribution

The desktop is a thin Electron client. It contains no PostgreSQL server,
production environment file, provider credentials or customer records.
Use [setup](setup.md) for the separate server and [environments](environments.md)
for independent development/production profiles.

## Obtain or build a client

Use an explicitly approved published release when one exists, or build from
source with repository access. Do not assume an app-store listing, public
download URL or Homebrew tap. Keep upstream Electron's OS requirements in mind;
the native target contract is macOS, Windows and Linux on **x64/arm64**, not
32-bit or universal macOS binaries.

```sh
npm ci
npm run build
npm run package:built
```

`npm run package` combines the last two operations. The packager resolves paths
from the repository, not the caller's directory. It requires synchronized
workspace/lockfile versions and a source-matching build stamp. A failed rebuild
invalidates the prior stamp. Build, packaging and cleanup coordinate through a
private repository-local lease; concurrent producers cannot overwrite installers.

Each invocation creates a new, non-overwriting `release/builds/<run>/` directory.
The final `OFE_PACKAGE_MANIFEST=...` line identifies the exact complete manifest.
It lists the host application/executable, ZIP and, on macOS, a fresh DMG, plus
version, architecture, digest and actual signing state. Failed attempts retain
a failure receipt and never masquerade as complete packages.

```sh
npm run package:built -- --help
npm run package:built -- --dry-run
npm run package:built -- --output release/builds/my-new-output
```

Only `package:built --dry-run` is the package preview; `npm run package` always
builds first. The preview does not create outputs or install/open an app.
An explicit output directory must be new.

Packaging inspects the actual native executable header, packed application
identity/version and build source stamp. It creates a real ZIP, extracts it
into an owned isolated directory, compares its complete tree and version, then
cleans that validation copy. DMGs additionally pass `hdiutil verify`.
Packager-owned Unix staging is permission-hardened before signing: group/other
write and special permission bits are removed while executable/read bits remain.
This keeps Linux vendor modes consistent with the safe extraction policy
without weakening exact mode/tree checks or mutating a signed application.
Production policy also enforces the pinned OS publisher/notarization checks.
Full SemVer remains in the packed manifest, artifact names, runtime and TUF
metadata. Independent OS numeric-version fields use the documented numeric core;
unsupported Windows numeric components are rejected, never truncated.

## Install deliberately

Ordinary local builds are **unsigned development installers**, with no update
publisher configured. An ad-hoc platform signature is not a trusted publisher.
Get the artifact from an approved source and verify its exact bytes. For example:

```sh
shasum -a 256 "/absolute/path/to/verified-installer.dmg"
```

Compare against a digest received through an independently trusted handoff, or
verify the approved TUF authorization. A checksum next to an untrusted download
does **not** establish authenticity.

On macOS, the human operator opens a trusted DMG and copies the app into the
intended application directory. For an unsigned, verified development build,
Apple's supported per-app **System Settings > Privacy & Security > Open Anyway**
exception may be available after an initial opening attempt.
[Read Apple's guidance](https://support.apple.com/en-us/102445). Do not bypass
malware/revocation warnings or managed-device policy. Never disable Gatekeeper
globally or recursively clear quarantine.

On Windows/Linux, extract an approved host ZIP into a **new user-owned directory**
and launch its fixed executable. Keep the prior app until the new one is
confirmed. Linux's TUF-only production policy must not be confused with an OS
signature. Do not execute an unverified ZIP merely because a SHA-256 file exists.
For managed updates, let the bounded native installer perform extraction.

An administrator-owned install or a read-only mounted image is not eligible for
automatic replacement. Use the approved native/manual installation process;
the updater never elevates privileges. A user-owned application directory is
required for archive replacement. Profiles/cache must stay outside the bundle.

Configure `OFE_SERVER_URL` for the packaged client; it otherwise uses loopback
4310. Remote origins require HTTPS. Named source launchers instead select the
correct development/production URL and profile. Sign in through the same HTTP
session as the browser.

## Signing, update trust and release evidence

See [native update trust](native-signed-updates.md) and [release operations](releases.md).
Production requires independently approved public TUF roots/policies plus Apple
Developer ID/notarization or Authenticode where applicable. Normal packaging
does not guess credentials or silently produce an unsigned stable release.
Explicit preview-only unsigned development updates still require TUF signatures,
exact hashes/lengths and safe archive validation.

Actions artifacts are temporary transfer/evidence, not a published release.
Public release manifests intentionally exclude private worktree paths and owner
sidecars. GitHub release assets do not themselves deploy or authorize a TUF
repository; the trusted operator must publish forward signed metadata/targets
to the configured HTTPS host. No root private key belongs in CI.

## Safe local artifact cleanup

```sh
npm run installers:clean -- --help
npm run installers:clean
```

The default previews only known files under **this checkout's** `release/builds`.
It refreshes the real default-branch ref without changing a branch/worktree.
A failed/stale refresh protects every affected artifact. Legacy files without
provenance, changed/manual files, symlinks, release candidates and published
assets are not disposable development installers.

Keep requested/sole handoff installers with repeatable
`--preserve /absolute/path/to/current-installer.dmg`.
Destructive cleanup additionally requires `--apply` and **real, recent,
inactive-owner evidence** supplied with `--owner-status /private/observed-status.json`.
Its fields are `observedAt` (UTC ISO timestamp), `worktree` (canonical path),
`head` (full current SHA) and `active` (the actually observed host status).
The observation must remain under 30 seconds old and agree with independently
read Git state. Do not manufacture an inactive status to force cleanup.
Without that evidence, installers remain protected.

The cleaner excludes current/requested artifacts, checks both source and owner
ancestry, verifies bytes/provenance, checks usage and rechecks immediately before
unlinking under the producer lease. Ahead/diverged, dirty, active and unverifiable
owners are preserved, even if an old artifact's source was merged. macOS checks
mounted images without detaching them. Missing usage tools and Windows's
unverified file-usage state preserve files conservatively.
Other checkouts/sessions, Downloads, installed apps and shared volumes are never
scanned or deleted. Cleanup does not archive a session or delete a worktree.
