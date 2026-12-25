# Development and packaging

Read [AGENTS.md](../AGENTS.md) and [setup](setup.md). Use Node.js 26+, the
committed npm lockfile and a dedicated local PostgreSQL installation.

## Commands

| Command | Purpose |
| --- | --- |
| `npm ci` | Restore locked workspaces and apply the tooling compatibility patch |
| `npm run dev:config` | Generate/preserve `.env.development.local`, independent of production |
| `npm run dev:database` | Start the isolated `ofe_development` PostgreSQL Compose service |
| `npm run dev:database:stop` | Stop only development PostgreSQL, preserving its volume |
| `npm run db:migrate` | Apply migrations/runtime grants to development only |
| `npm run prod:config` | Generate a separate private production profile; legacy adoption is explicit |
| `npm run db:migrate:prod` | Explicit production migration, never the dev default |
| `npm run dev` | Run Vite and Express with shared-contract rebuild |
| `npm run lint` | TypeScript/React/accessibility lint, zero warnings |
| `npm run typecheck` | Strict app, test and shared-contract checks |
| `npm test` | Unit and isolated PostgreSQL integration tests |
| `npm run build` | Build contracts, web client, server/worker/migrator and thin desktop |
| `npm run build -- --server-only` | Git-free container/server build; does not compile or mark a desktop installer ready |
| `npm run check` | Lint, types, tests and one production build |
| `npm run test:browser` | Browser Playwright projects against isolated servers |
| `npm run test:desktop` | Only the thin Electron client project |
| `npm run test:clients` | Both Playwright client projects with two workers |
| `npm start` | Run the built Express server with the production profile only |
| `npm run desktop` | Open the thin Electron client against the production URL |
| `npm run desktop:dev` | Open an isolated development client against Vite |
| `npm run package` | Build and package the desktop client for the host OS |
| `npm run package:built` | Package existing build outputs without rebuilding |
| `npm run installers:clean` | Preview only provenance-scoped known local installers; unknown/active owners remain protected |
| `script/release.sh --help` | Explain local preparation and explicitly authorized full release operations |
| `npm run operator -- --config /srv/ofe-encrypted/operator.json` | Explicit root/Linux protected-storage console; never run against laptop storage |

The browser and desktop tests require a preceding production build. They create
temporary profiles, files, real disposable PostgreSQL databases, and loopback
HTTP model/MCP/identity fixtures. They never use real provider keys, customer
records, existing desktop profiles or live customer systems. PostgreSQL fixture
creation is refused off loopback. Temporary database names are generated and
only those exact databases are removed.

Dev and production use independent databases, configuration, keys, storage and
ports. Launchers reject cross-environment profiles and tests never load production.
See [environment isolation](environments.md), including the safe legacy upgrade.

The production web build caches shared validated contracts/Zod separately from
the application UI. Feature panels and Markdown remain lazy boundaries; chunk
warnings are fixed at these real ownership boundaries, not by raising limits.

On Linux, use Xvfb for Electron. The isolated CI test launcher may use
`--no-sandbox`; production never adds that flag. Browser testing does not need
control of an existing desktop session.
The narrowed Electron test environment forwards both `DISPLAY` and
`XAUTHORITY`; forwarding only the display number drops Xvfb's authorization
cookie and prevents the native client from starting.

Isolated desktop tests set `OFE_CLIENT_AUTOMATION=1` together with their fresh
`OFE_CLIENT_PROFILE_DIR`. Their native windows remain hidden/non-focusable and
render without background throttling, so they cannot steal focus or receive
physical keystrokes while the user works. The normal client stays visible;
automation mode refuses to start without an explicit isolated profile.

The combined command uses two workers and no automatic test retries. The
isolated desktop/client test launchers first materialize the locked Electron package's lazy native
runtime once, before Playwright starts workers or its inspector handshake.
This restores dependency bytes only and does not open a window.
Development Electron tests use Playwright's default startup loader; an explicit executable
path is reserved for packaged artifacts. After packaging, set
`OFE_TEST_PACKAGED_CLIENT` to the artifact executable and run `test:desktop`
against a disposable server/profile. Packaged smoke testing launches that
executable with a loopback-only browser debugging endpoint and connects through
Playwright's Chromium CDP interface. It does not depend on a racing main-process
Node inspector handshake or add test hooks to production code. The readiness
probe waits for the actual app frame URL and completed initial navigation before
attaching, not a fixed sleep; Electron can advertise its target before its first
frame URL is committed. The exact spawned process is closed after each run.

Client lifecycle coverage also boots an isolated development Vite frontend.
This exercises React Strict Mode's overlapping session probes and expiration
while a workspace opens, not just production bundles. Anonymous probes must
reach sign-in without expiring an absent session; account, workspace and session
changes must still reject stale responses.

Invitation browser coverage exercises signed-out and signed-in existing
accounts, wrong-account recovery, single-use failures, accounts without current
memberships, required password changes and unchanged account creation. SSO tests
verify registered-account acceptance and role preservation with synthetic
issuer/state/PKCE fixtures. Authentication fixtures remain separate from demo
workspaces; never seed shared accounts or real invitation links into demo data.
The invitation teardown also covers late asynchronous HTTP admission during
shutdown: it must return a correlated, uncached 503 instead of starting another
event stream or attempting diagnostics after the runtime log writer closes.

The HTML entry links the global stylesheet directly. This lets development
styles load from the same origin under the existing strict Content Security
Policy, rather than relying on Vite's inline CSS injection. Do not add
`unsafe-inline` to make styles work; the dev browser regression checks applied
styles, token typography and stylesheet policy violations.

## Functionality report and UI gallery

The [coverage report](functionality-coverage.md) separates full, partial, missing
and intentionally excluded reference capabilities. Its screenshots use only
disposable synthetic fixtures and a production web build, not a real profile or
live external tenant.

After configuring the existing local PostgreSQL test setup, reproduce the
evidence with:

```sh
npm run build
OFE_CAPTURE_UI_GALLERY=1 npm run test:browser -- tests/browser/ui-gallery.spec.ts --workers=1
OFE_CAPTURE_NATIVE_GALLERY=1 npm run test:desktop -- tests/desktop/native-files.spec.ts
OFE_CAPTURE_NATIVE_CUSTODY=1 npm run test:desktop -- tests/desktop/custody.spec.ts
OFE_CAPTURE_UPDATES_GALLERY=1 npm run test:browser -- tests/browser/native-updates.spec.ts
OFE_CAPTURE_OPERATOR_GALLERY=1 npm run test:browser -- tests/browser/operator-recovery.spec.ts
node scripts/build-coverage-report.mjs
```

The capture rejects external network access, waits for rendered records and
generates the PNG manifest under `docs/ui-evidence/`. Ordinary client tests skip
this opt-in scenario. The builder derives the Markdown, offline HTML and CSV
from `docs/ui-evidence/capability-inventory.json`, checks every evidence link,
and produces a PDF and full-size screenshot ZIP in the ignored
`artifacts/functionality-coverage/` folder. An optional first argument selects a
different output folder. Update the inventory when behavior changes; do not
hand-edit generated totals.

The native file capture appends three actual hidden desktop views to the matching
web snapshot. Its native picker/editor are synthetic fixtures; real filesystem,
cookie-session, scope, source-version and HTTP import behavior remains active.
Run both captures at the same committed application snapshot before building
the combined evidence. Ordinary desktop tests never write gallery artifacts or
control the user's existing apps.
The custody capture then appends five secret-free native protection/recovery
views. It stops its disposable fixture server and restarts the isolated native
client to prove actual encrypted offline recovery. Passphrases/recovery kits
are never captured. Run all three captures at the same code snapshot.
The update capture adds two browser views driven by the actual TUF verifier and
an explicitly synthetic native OS bridge. It does not certify signing,
notarization or an actual installer run and does not increase native capture
counts. Run it at that same committed snapshot.
The operator capture adds three production-console views with real encrypted
file recovery and explicitly synthetic Linux/Compose adapters. It is a
separate privileged local destination, not a normal workspace route or proof
of a live encrypted host.

## Database changes

Every data-bearing feature also updates the [fictional demo fixtures and coverage
guards](demo-workspaces.md#adding-or-changing-features). Required kinds/states,
new destinations, workflow definitions and new tables cannot be represented by
an empty dataset or only a declared coverage label. Keep live execution and
credential access unavailable in the demo.

The prototype has an immutable consolidated `001_initial.sql` baseline and its
matching `.down.sql`, replacing the earlier 48-file history. The incremental
`002_initial_password_change.sql` adds the first-login restriction without
changing existing passwords or the baseline checksum. Older prototype databases
are incompatible: do not modify their history or reset them before this PR is
merged. Follow the [explicit post-merge reset](environments.md#prototype-baseline-reset).

Future changes use a new numbered up migration and matching `.down.sql`; do not
edit an applied checksum. Preserve RLS and record ownership in every new table.
The migration owner is privileged; the HTTP server role must remain restricted.
Use `npm run db:migrate -- --down` only against a disposable or properly backed-up
installation. Rolling back the initial baseline removes the complete
application schema and its data, not just one feature.

The latest rollback removes only its incremental change. Password-restriction
rollback refuses while an initial password change is outstanding. Rolling back
the entire schema requires reversing each migration, not just the latest one.
Tests exercise the full schema, incremental/full-chain rollback/reapply and refusal of
incompatible or changed histories without data deletion. New source-backed
records need tenant-safe foreign keys, including memory cleanup when their
source is deleted. Do not disable RLS or weaken tests to make fixtures pass.

Register feature maturity and defaults explicitly in the shared UI contract.
Use the shared resolver and server-side `ExperienceService.requireFeature` for
experimental entrypoints; hiding navigation alone is not enforcement.
See [feature adoption rules](feature-settings.md#adding-or-graduating-a-feature).

## Provider/integration work

Keep credentials server-owned and use existing adapters, approval coordination
and error framing. Do not expose shell, arbitrary filesystem, environment or SQL
operations as model tools. Revalidate source scope, cancellation and leases
before committing generated results.

Use synthetic transport fixtures to verify OAuth state, PKCE, refresh,
permissions, malformed replies, paging, uncertainty and cleanup. Live tenant
validation requires explicitly configured credentials; never imply fixture
coverage proves an external tenant is ready.

## Dependency patch

The manifest overrides vulnerable older glob/matcher ranges with patched
`glob` and `minimatch` releases. The accessibility plugin's three legacy callable
imports are updated to the named matcher export by the versioned `patch-package`
patch. It changes imports only and retains upstream licensing.

`domutils` is overridden because `html-to-text` still resolves an `htmlparser2`
that depends on the vulnerable 3.x line. Drop the override once `html-to-text`
adopts `htmlparser2` 11 or later.

`postinstall` fails if the patch is incompatible rather than silently removing
accessibility checks. Focused tests execute the patched rule and pre-aborted
glob traversal. Remove/regenerate the patch when upstream fixes compatibility;
never force vulnerable downgrades or bypass installation errors.

## CI and publication contract

This repository is public. PR CI remains strict
`pull_request.types: [ready_for_review]`; opening/pushing a draft does not run it.
PRs open as draft and a maintainer marks one ready for review to validate it.
Ordinary commits omit `[skip ci]`: GitHub skips `pull_request` workflows when the
PR head commit contains it, including the readiness run. Only release-script
commits keep it. A new readiness
transition validates that event's revision only. Opening a PR already ready or
pushing later commits does not emit `ready_for_review`.

The preserved workflow also supports protected-branch pushes, merge-group
revisions and manual dispatch for an operator's later authorized validation.
It provisions synthetic PostgreSQL, installs once, audits, runs checks/build
once, verifies browser/desktop projects and packages the existing outputs.
It does not use real service credentials.
Native build/package validation runs before the expensive suites, so an archive
failure cannot waste a complete database/browser run. Lint, strict types, the
entire unit/PostgreSQL suite, client suite and final live-head gate all remain
required; the same built outputs are reused rather than rebuilding.
The verification runner is pinned to Ubuntu 24.04 rather than an automatically
migrating `ubuntu-latest` image. Its 30-minute job ceiling covers the measured
full PostgreSQL suite plus client/package checks on the private two-CPU runner;
test deadlines, coverage and required gates are unchanged.

For authorized current-head validation without changing draft state:

```sh
gh workflow run ci.yml --ref YOUR_BRANCH \
  -f pr_number=YOUR_PR_NUMBER -f expected_head_sha=FULL_CURRENT_HEAD_SHA
```

The selected ref, immutable event SHA, checkout and live same-repository PR head
must match, both before work and at the final gate. This produces checks on that
exact revision. Re-running an old run or dispatching the default branch without
these inputs is not validation of a new PR head. No protection/ruleset setting is
changed. Only an explicitly invoked [full release](releases.md) uses the separate
ready version-bump PR and approved green/no-CI merge policy.

## Desktop and server artifacts

The canonical sunflower artwork is `apps/web/public/sunflower.svg`. Run
`npm run icons` after editing it to regenerate the checked-in PNG, macOS ICNS
and Windows ICO under `apps/desktop/assets`. Generation uses isolated headless
Chromium; install the existing Playwright Chromium browser if it is missing.
Normal builds use the checked-in native assets and do not need a browser for
icon conversion.

The desktop packager includes only the thin compiled client, package metadata,
sunflower assets, production client dependencies and MIT license under `release/`. It excludes
server source, tests, `.env`, profiles, database files and customer exports.
Its server URL comes from `OFE_SERVER_URL`, not a bundled server key.

The [distribution guide](distribution.md) explains fresh build stamps, isolated
archive validation, per-run non-overwriting ZIP/DMG outputs, private provenance,
installation and conservative cleanup. The [release guide](releases.md) covers
version transactions, recovery and gated production CI.

Desktop artifacts are unsigned development builds by default. Explicit
publisher release policy enables strict native signing/notarization and TUF
bootstrap packaging; no credentials are included or invoked by ordinary
development packaging. See [signed updates](native-signed-updates.md).

For the server, build the Compose image with `--no-cache` before starting the
migration/API services. The image prunes development dependencies; the runtime
uses the non-root Node user. Its explicit server-only build does not need `.git`
or a Git executable and never produces desktop provenance. Local release state,
signing/configuration scratch, generated artifacts and logs are excluded from
the Docker context. Conventional deployments need their own coherent
PostgreSQL/file/key backups. The optional [Linux/LUKS operator
profile](operator-storage-recovery.md) enforces protected mounts and real
whole-state encrypted recovery in a separate process. Never give the HTTP
process migration administrator credentials.
