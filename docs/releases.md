# Release operations

The entrypoint is [`script/release.sh`](../script/release.sh); existing
`scripts/` build/package consumers remain intact. Creating or testing these
commands is **not permission to run an actual release**.

## Preview and local preparation

Use Node.js 26+, npm, Git and authenticated `gh`. Work from the intended
repository with a clean index/worktree, isolated test PostgreSQL and the
[documented client prerequisites](development.md). Do not run release work
against production data or the user's installed app.

```sh
script/release.sh --help
script/release.sh --dry-run v0.3.0
script/release.sh --prepare v0.3.0
```

Help and dry-run make no version, build, fetch, commit, PR, merge, tag or
publication changes. Preparation stages the chosen version, restores/audits the
locked dependencies, runs `npm run check`, client tests and host packaging with
isolated ZIP installation validation. It retains the chosen version files and
complete local installer manifest, but commits/pushes/publishes/installs nothing.
It never opens an app or DMG on the desktop.

Accept strict SemVer 2.0 with one optional lowercase `v`, including
`1.2.4-rc.2+build.007`. Preserve prerelease/build suffixes. Root, workspace and
lockfile versions are synchronized before building; runtime diagnostics and
MCP client identity derive from that version rather than hardcoded strings.
SemVer precedence ignores build metadata without discarding it from identity.

The script selects the actual published baseline for the maintained line/channel,
not the newest tag date or an unrelated newer major. Confirmed first releases
have no gap warning; unknown baselines block. Skipping a core component or
same-channel numeric prerelease counter warns visibly. Backwards versions are
rejected. Equal-precedence published versions need the original attempt/source
identity, not another tag or overwritten asset.

## Explicit full release

```sh
script/release.sh v0.3.0
```

**This invocation explicitly requests remote merge, tag and publication.**
Start a new bump from a clean, up-to-date default branch in a dedicated checkout,
or resume its exact recorded release branch. Use a forward version for a new
bump PR; `--prepare` can validate the current version without publishing.

The command reads repository policy and fresh default-branch state, validates
locally, then commits only version files with a generated `release: <version>
[skip ci]` subject and `--no-gpg-sign`. It creates/resumes one focused **ready**
version-bump PR using the repository template. This is the explicitly approved
full-release exception, not permission to mark ordinary/audit PRs ready.

It watches the exact captured head with native `gh pr checks --watch --fail-fast
--interval 10`. Green checks permit a normal protected merge. The approved
no-CI policy permits merging only after authoritative empty runs/checks/statuses
and **no required checks**, with a bounded discovery interval. An API error,
unknown state, missing required check, cancellation or unexpected skip is not
"no CI". Required reviews, conflicts and merge queues remain enforced.
The script does not use admin bypass, enable GitHub auto-merge or change
repository protections. GitHub's auto-merge feature need not be enabled for
this explicitly gated normal merge.

Only actual merged state and its real merge SHA permit tagging. The source must
belong to the refreshed default branch and carry the chosen versions. No tag is
made from an unmerged PR head or a later unrelated `HEAD`. Tags are never forced.
Ambiguous pushes are reconciled against live refs.

`[skip ci]` and token-created events can suppress automatic workflows, so the
script discovers the exact `release.yml` tag/SHA run and explicitly dispatches it
when none exists. It watches that run, rejects failed/cancelled/skipped publisher
jobs, then downloads and checks **every final native asset**. An Actions upload
or green workflow without the intended final assets is not release success.

## Production CI configuration

The repository stays private. No signing identities, approved TUF bootstrap,
release enablement or tap is supplied by the source code.
`.github/workflows/release.yml` fails closed until maintainers configure:

| Setting | Meaning |
| --- | --- |
| Repository variable `OFE_RELEASE_ENABLED=1` | Explicitly allow the release pipeline |
| Repository variable `OFE_RELEASE_POLICIES` | JSON map keyed by `darwin-x64`, `darwin-arm64`, `win32-x64`, `win32-arm64`, `linux-x64`, `linux-arm64`; each value contains validated production `policy` and independently approved public `bootstrapRootBase64` |
| Protected `release` environment | Maintainer-owned approval/deployment rules and platform signing secrets; configure it deliberately, do not assume an environment name creates protection |
| `OFE_MAC_SIGN_IDENTITY` | Pinned Developer ID identity matching the policy team |
| `OFE_MAC_CERTIFICATE_P12`, `OFE_MAC_CERTIFICATE_PASSWORD` | Environment secrets for the owned ephemeral macOS signing keychain |
| `OFE_NOTARY_API_KEY`, `OFE_NOTARY_KEY_ID`, `OFE_NOTARY_ISSUER` | Environment secrets for a scoped temporary notary profile |
| `OFE_WINDOWS_CERTIFICATE_PFX`, `OFE_WINDOWS_CERTIFICATE_PASSWORD` | Environment secrets for the owned ephemeral Windows certificate set |
| `OFE_WINDOWS_TIMESTAMP_URL` | Explicit HTTPS Authenticode timestamp service |

Use public-only TUF root metadata, never offline root private keys. The policy
must bind the exact platform/architecture, HTTPS endpoints, ZIP target, app ID,
stable/preview channel and native signer. Production cannot use the unsigned
development exception. Store secrets only in the intended environment; they
are not command-line inputs to the release entrypoint or packaged resources.

After cheap policy checks, one Linux job verifies the exact tagged client/server
revision. Native jobs then build/package their own compatible host target:
Ubuntu x64/arm64, macOS Intel/arm64 and Windows x64/arm64. The matrix contains six
actual targets, not a Cartesian product. It fails fast and publication requires
all targets. OS/runtime compatibility checks still require those real runners;
a local header check does not certify another platform.

Signing setup runs only in an explicitly hosted release job, never on a laptop.
It captures owned identities, uses an isolated keychain or newly imported
certificate set, preserves pre-existing identities, and runs cleanup on success
or failure. Packaging verifies the actual native publisher and notarization.
Private worktree sidecars and signing material are never uploaded.

The collector validates same-run target receipts, exact version/source and
transferred bytes. It creates useful install/upgrade notes and a public manifest.
Publication creates a draft first, never clobbers existing bytes, then publishes
only after all gates. Conflicting/ambiguous partial drafts are preserved for
operator reconciliation. Temporary CI artifacts are retained seven days; final
release assets are a separate destination.

### TUF publication is a separate authority

A GitHub release does not configure an update host or authorize a target merely
by supplying a checksum. The trusted operator uses the existing
[`native-update-repository.ts` publisher](native-signed-updates.md) on the
appropriate native host, with retained publication state, forward metadata
versions and approved online role keys. Root keys remain offline.
Deploy its immutable metadata/targets and final timestamp to the configured
credential-free HTTPS origin using the installation's approved deployment
process. No network publisher, hosting account or external domain is invented.
Clients remain unconfigured/unavailable until a real approved trust policy is
installed. Never clear client state or re-bootstrap from the mirror to recover.

## Failure and replay

Private `.ofe-local/releases/v<version>.json` journals contain exact original and
expected version bytes, starting source, branch/PR/head, actual merge/tag/run
identities and package manifest. They are ignored by Git. Keep them until the
attempt is resolved.

```sh
script/release.sh --recover v0.3.0
```

Recovery restores only unchanged owned version files, including partial local
staging. Concurrent/manual edits are preserved with the original snapshot.
Failure never resets a checkout, amends commits, force-pushes, deletes a remote
release, replays a provider action or pretends to undo a merged bump.
After a committed/pushed failure, a version-only local rollback diff can remain;
the journal distinguishes it from unrelated work. Resolve an explicitly blocked
head/publication identity rather than creating duplicate PRs/tags.

Inspect the captured CI job/log URL on failure. Fix validation and retry the same
unpublished attempt where its identity is unchanged. Changed code under an
immutable published version needs a new version. A fixed candidate under an
unpublished failed remote tag is not automatically retagged; that requires an
explicit operator decision and proof that every destination is unpublished.

## Future Homebrew preparation

No tap is assigned. After a real **public**, accessible, signed/notarized
release exists, prepare metadata locally:

```sh
node --import tsx scripts/release-ci.ts prepare-homebrew \
  --version 0.3.0 --sha FULL_MERGED_SHA --tag v0.3.0 \
  --output /private/new-open-field-engineer.rb
```

This verifies the actual published assets first and refuses private/unverified
downloads. It writes one new cask file only. It does not create a tap, change
visibility, commit to another repository, run Homebrew or publish anything.
Choosing/authorizing a tap and maintaining its delivery policy remain separate
maintainer decisions.
