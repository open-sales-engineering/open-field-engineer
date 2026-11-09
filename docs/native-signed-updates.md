# Authenticated native updates, restart recovery and signing

The native client uses maintained `tuf-js` (TUF 1.0 metadata/specification
profile) rather than an application-written signature shortcut. Targets,
snapshot and timestamp metadata must bind the same exact platform, architecture,
channel, app identity, version, byte length and SHA-256. A successful HTTPS
response is not update authority.

## Installed client

**Native authenticated updates** is available in native Settings and the bundled
protected recovery page. It never uses customer data, login cookies, provider
keys, a model or MCP transport. Startup checks and verified automatic downloads
are separate opt-in device preferences, off by default. Installation always needs
exact version/digest review and an additional native confirmation.

1. Check authenticated metadata.
2. Download and verify the exact selected archive or native installer.
3. Confirm its version/digest in the UI and the additional native dialog.

The current packaged macOS/Windows application identity is verified before mirror
contact or bootstrap persistence. Linux's initial root still requires an
approved authenticated package/bootstrap channel. The downloaded artifact must
also satisfy the pinned
native publisher policy: macOS code signing and OS notarization assessment,
Windows valid Authenticode with the expected certificate fingerprint, or the
authenticated Linux target policy. The exact artifact/trust is checked again
after confirmation.

For legacy `installer` delivery, opening is handed to the OS for manual
installation. It is not proof of installation or permission to stop server jobs.
Unknown/consumed installer outcomes cannot replay the same approval.

For explicit `archive` delivery, a TUF-authorized ZIP is preflighted in full and
extracted only into a new private staging directory. Its real packed
`@ofe/desktop` version must match metadata. Fixed platform layouts, exact expanded
length/CRC, entry counts, expansion ratios, duplicate/case-colliding ancestors
and bounded ASAR headers are checked. Traversal, absolute/drive/reserved names,
encrypted/special entries, external/dangling/cyclic link chains and corrupt
archives fail closed. Internal framework links remain supported. Limits are
20,000 entries, 512 MiB per file/download, 2 GiB expanded total and a 200:1
compression ratio. Download bytes and extraction/staging file progress are
reported as distinct phases, not installation proof.

After native confirmation, only the verified app is staged on its installation
volume. A physically separate copy of the current trusted Electron runtime owns
the helper. It outlives this client, waits for its exact processes to exit, checks
for other holders, transactionally retains the old app and replaces the fixed
app root. It never terminates another client or requests elevation. The new app
must render its bundled protected page and acknowledge its exact version/tree
and required signature before healthy restart is recorded. Server availability
does not determine native binary health; protected offline recovery remains usable.

Replacement requires a user-owned unchanged installation parent, with no public
write permission, and space for the actual staged app/helper sizes. Use an
approved native installer for an administrator-managed installation. macOS and
Linux archive replacement require the fixed `lsof` holder checker; Windows uses
the fixed literal-path PowerShell process/signature adapters. Missing tools or
permissions fail visibly, never through an unsigned/privileged fallback.

Unconfigured builds remain explicitly unavailable. Ordinary unsigned development
packaging still includes no update trust. The separate
`OFE_DEVELOPMENT_UPDATES=1` plus `OFE_UPDATE_POLICY_FILE` opt-in may bundle an
independently approved root only for `preview`, `archive`, `unsignedDevelopment:
true`, `signer: {"kind":"tuf"}`. It cannot combine with production signing
enforcement or authorize stable unsigned macOS/Windows updates. These downloads
still require real TUF signatures and exact bytes; a same-mirror checksum or
mirror-supplied self-signed root never authenticates them. No Gatekeeper,
antivirus, quarantine or global OS policy is disabled.

## Interrupted replacement and recovery

The private profile's `updates/application/installation.json` is a typed,
revisioned write-ahead journal with exact directory identities and app-tree
digests. Profile/credential/update-trust storage must remain outside the app.
Archive operations use physical filesystem APIs, not Electron's virtual ASAR
view, without changing its global filesystem policy. The bundled helper is
self-contained and does not depend on a source checkout or system Node.

An exited unacknowledged new process permits verified rollback and one restart
of the previous app, which also needs an actual startup acknowledgement.
A still-running unacknowledged client is not killed or overwritten: status becomes
recovery-required. Changed copies and uncertain/failed cleanup are preserved for
inspection. Native Settings and protected recovery expose the exact retained
attempt; recovery needs its own native confirmation and never clears TUF versions,
restores credentials or replays provider actions.

An uncatchable interruption between directory renames can leave the fixed app
path absent. The journal's `recoveryRuntime` contains the exact retained verified
runtime's `executable` and `helper` paths. Close remaining client instances, inspect
that owned journal, then invoke only those retained files for explicit recovery:

```sh
ELECTRON_RUN_AS_NODE=1 "<recorded executable>" "<recorded helper>" \
  "<original profile>/updates/application" "<exact attempt UUID>" recover
```

These are values read from the local journal, not a downloaded command or a
generic shell interface. The recovery helper revalidates the pinned previous
tree and required native signature; mismatched copies/guards require operator
inspection. A live or unverifiable updater in another profile retains its lock.
Do not delete the journal, guards or trusted metadata to force a retry. The
Electron Node-mode capability is used only for the owned helper; builds that
deliberately disable it must use the approved native-installer route.

## Trust and rollback/freeze protection

The initial root and public policy are shipped inside the authenticated native
package. The bundled root digest must match the package policy, and its own
declared threshold must verify. Existing trusted metadata is retained; missing
or corrupt trust state requires authenticated recovery, not an automatic reset.

TUF follows sequential dual-authorized root rotation, timestamp/snapshot/target
versions, referenced hashes/lengths, role thresholds and expiry. Expired
intermediate roots may be traversed to a valid final root according to the
library/specification; a mirror cannot skip an intermediate quorum.
The client also rejects a substantially backwards observed update clock.
Target download, native signature checks and exact native confirmation are
separate gates. The UI records client/spec/root revision and the failed role
without copying provider responses, private keys or filesystem paths.

Metadata versions and application versions are distinct. App upgrades use
semantic-version precedence, preserving hyphenated prereleases, large numeric
identifiers and build metadata semantics. The default client does not install
an older/equal application. An intentional code rollback must be authorized
through forward current metadata/release policy, never by clearing client
state or restoring an old repository snapshot.

TUF authorizes distribution. It does not prove software safe, source review,
license compliance, vulnerability status, SLSA Build Level 3 or Sigstore
provenance. No such supply-chain certification is claimed.

## Operator root ceremony and local publication

Use the reviewed local tooling:

```sh
node --import tsx scripts/native-update-repository.ts --config /operator/private-config.json
```

Its strict configuration has:

- `action`: `bootstrap`, `rotate-root` or `publish`; `output` is a local repository.
- `keys`: private Ed25519 key-file arrays for each top-level role.
- `root`, `rootExpires`, optional per-role `thresholds`, and `previousRootKeys`
  for sequential old/new root authorization.
- For publication, forward `versions`, explicit future `expires`, and exact
  `artifacts` with native verification policy/application-executable references.

Private keys must be small regular private files. Root, targets, snapshot and
timestamp use distinct keys; repeating one signer is not an independent quorum.
Use protected offline root custody and independent custodians/quorum appropriate
to the release policy. Routine publication rejects root private-key loading.
If root quorum is lost/compromised, online-role recovery cannot recreate it:
use a newly authenticated bootstrap.

`bootstrap` writes versioned authenticated root/public bootstrap bytes.
`rotate-root` signs the next root with the old and new authorized quorums.
Preserve every required sequential root in the served metadata history.
`publish` verifies the prebuilt native app/artifact policy, retains exact
hash-prefixed target bytes and immutable versioned metadata, then atomically
publishes timestamp last. It refuses role-version rollback, changed published
bytes, unsupported expiry windows or partial artifact staging. It performs no
GitHub/network publication, builds no replacement artifact and uses no CI secret.
Promote the same verified bytes through the operator's approved hosting process.

Freshness limits are explicit: targets up to 90 days, snapshot 14 days,
timestamp 2 days. Renew timestamp on an approved schedule before expiry; restoring
an older object-store backup is not a valid forward publication strategy.

## Release packaging gates

Ordinary `npm run package:built` remains explicitly unsigned development
packaging. It includes no update trust configuration.

Release packaging requires both `OFE_SIGNING_REQUIRED=1` and
`OFE_UPDATE_POLICY_FILE`. The public JSON input is:

```json
{
  "policy": {
    "format": "open-field-engineer-tuf",
    "schemaVersion": 1,
    "metadataUrl": "https://updates.example.test/metadata",
    "targetsUrl": "https://updates.example.test/targets",
    "targetPath": "native/darwin-arm64.dmg",
    "bootstrapSha256": "<exact SHA-256 of the authenticated root file>",
    "platform": "darwin",
    "arch": "arm64",
    "channel": "stable",
    "appId": "org.opensalesengineering.fieldengineer",
    "signer": {"kind": "apple", "teamId": "<publisher team ID>"}
  },
  "bootstrapRootFile": "/operator/public/bootstrap-1.root.json"
}
```

The package receives only the public policy/root bytes, never the input's
operator path, private keys or credentials. Platform/architecture, HTTPS,
root digest and root threshold must match before packaging can proceed.

macOS releases require `OFE_MAC_SIGN_IDENTITY` matching the pinned team and an
already configured `OFE_NOTARY_KEYCHAIN_PROFILE`. Packager signing is strict,
hardened, identity-validated and **not** continue-on-error. The app is notarized;
the generated DMG is signed, submitted through the existing keychain profile,
stapled and assessed before it is reported. No Apple password is accepted as a
script argument or committed. Run this only on an authorized signing host.

Windows packages use the pinned certificate-store identity, explicit HTTPS
`OFE_WINDOWS_TIMESTAMP_URL` and fail-on-error signing. Operator-produced
MSI/EXE installers must pass the same Authenticode policy before publication.
Linux installer targets use the authenticated TUF digest; initial root
distribution must still come through an approved authentic package/bootstrap.

Archive target metadata additionally carries `archive` with format `zip`, the
fixed root (`Open Field Engineer.app` on macOS, `open-field-engineer` otherwise)
and fixed executable path. The baked policy selects `delivery: "archive"` and an
exact `.zip` target. Publication extracts, checks the real embedded version and
verifies the app under the same policy before signing target metadata. The
existing local publisher verifies artifacts on their matching native host;
operate platform-specific repositories/policies unless an approved publisher
coordinates all verified platforms. Do not silently drop another platform's
targets when replacing a metadata set.

No signing credential, real notarization, publication or installation is supplied
by the source repository. Synthetic tests verify actual TUF signatures/rotation,
expiry/rollback/mixed-snapshot rejection, changed bytes, wrong native publisher,
exact approvals and uncertain outcomes. Native OS signing/notarization adapters are synthetic unless explicitly validated
on an authorized signing host. Tests use actual synthetic TUF signatures, real
bounded files/archives, interrupted owned processes and hidden isolated clients;
they never replace or control the user's installed app.
