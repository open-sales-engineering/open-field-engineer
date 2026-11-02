# Development and packaging

## Commands

Use Node.js 26+ and the committed npm lockfile.

| Command | Purpose |
| --- | --- |
| `npm ci` | Restore locked dependencies and apply the tooling compatibility patch |
| `npm run dev` | Build main/preload and run Electron with Vite HMR |
| `npm run lint` | TypeScript/React/accessibility lint, zero warnings |
| `npm run typecheck` | Strict renderer/main/test contracts |
| `npm test` | Deterministic unit and integration tests |
| `npm run build` | Production renderer and CJS desktop/preload |
| `npm run check` | Lint, types, tests and production build |
| `npm run test:desktop` | Playwright against the actual built Electron app |
| `npm start` | Run the already-built desktop app |
| `npm run package` | Build and create a runnable app for the host OS |
| `npm run package:built` | Package already-built outputs without rebuilding |

Desktop tests require a preceding production build. They create and delete
dedicated temporary profiles, synthetic records, and loopback provider/MCP
servers. They do not use real API keys, existing customer profiles or live
customer systems. Tests cover CRUD/restarts, environment-key transport,
cross-account isolation, MCP discovery/approval/denial, and provider cancellation.

On Linux, run desktop tests under Xvfb. The test launcher may use `--no-sandbox`
on isolated Linux CI runners; production startup never supplies that flag.
Do not use test profiles for real data.

## Dependency patch

Current upstream tooling still depends on vulnerable older glob/matcher ranges.
The manifest pins patched `glob` and `minimatch` versions through overrides.
The accessibility plugin's three legacy callable imports are changed to the
patched matcher's named export by the versioned `patch-package` patch.

The patch changes imports only, preserving the plugin's rules and upstream
license. It is applied by `postinstall`; an incompatible upstream update fails
installation rather than silently dropping accessibility checks. A focused
test executes the patched rule and checks pre-aborted glob traversal.

When upgrading the plugin, check whether upstream has fixed the imports and
remove/regenerate the patch as appropriate. Never bypass installation failures,
weaken lint rules, or force-downgrade security tooling to clear an audit.

## CI contract

This repository currently uses strict private-repository PR CI:
`pull_request.types: [ready_for_review]`. Draft creation and pushes do not run
PR CI. Marking a draft ready validates that event's revision. A PR opened
already ready does not emit the event; later ready-PR pushes do not either.

For every new head, return the PR to draft and mark it ready again, or manually
dispatch CI against the exact feature branch and confirm the run's commit SHA.
Do not reuse an old run as evidence for a new head. Protected-branch pushes,
merge-group revisions and manual dispatch remain supported.

The workflow uses one Linux install/build pipeline with two test workers, npm's
download cache, pinned actions, and failure-only test artifacts. It does not
duplicate builds before packaging. Configure required checks according to
your team's readiness/manual-dispatch policy; no protection settings are changed
automatically by this app or its tooling.

## Packaging

`@electron/packager` creates the host OS app under `release/`. Packaging includes
the compiled app, production dependencies, package metadata and license, not
source/test directories, `.env` files, profiles, SQLite databases or exports.

These local packages are unsigned development builds. Public release installers,
macOS signing/notarization, Windows signing and an update service are not
configured. Review and set up those release processes before distribution.
