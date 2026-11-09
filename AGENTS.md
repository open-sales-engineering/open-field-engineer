# Contributor guide

This is an independently written, provider-neutral client/server app. Keep examples,
prompts, defaults and integrations organization-neutral. Do not add proprietary
source, internal project references, credentials or real customer data.

See [architecture](docs/architecture.md) and [development](docs/development.md).

- `apps/server` owns PostgreSQL, authentication, credentials, integrations and jobs.
- `apps/web` is a React HTTP client. `apps/desktop` is a thin Electron shell.
- `packages/contracts` defines validated API/domain contracts, not server access.
- `packages/platform` contains bundled Node-only local primitives, never renderer APIs.
- Every operation checks user identity, workspace membership and record ownership.
- Career records and credentials remain private to their owner within a workspace.
- Server sessions use HttpOnly cookies; OAuth state and PKCE stay server-owned.
- Never allow ordinary users to read arbitrary server environment variables or run commands.
- Core mutations are transactional and return a revisioned app snapshot; dedicated
  workspaces use typed, versioned responses with optimistic conflict checks.
- External tool execution requires approval for that exact job and call.
- Prefer API for explicitly paired equivalent operations; preserve MCP-only capabilities.
  Never retry an API failure through MCP. See [integration routing](docs/integrations.md).
- Jobs survive client navigation/disconnection and remain cancellable by their owner.
- Native offline data is explicit, encrypted and read-only; it never restores credentials or replays queued actions.
- The Linux root operator is a separate local process. Never give its Docker/database authority to workspace HTTP or model tools; protected runtimes require fresh pinned storage receipts.
- Run `npm run check` and the relevant browser/desktop tests before submitting code.
- Tests use isolated PostgreSQL databases, temporary folders and synthetic fixtures.
- Development commands use `.env.development.local` / `ofe_development`;
  production uses its separate profile and database. Never fall back across
  environments, copy production data into dev, or pass migration credentials
  into HTTP/desktop processes. See [environment isolation](docs/environments.md).
- Every new or changed data-bearing feature must ship coherent fictional demo
  fixtures and scenario tests. Update the exhaustive view/workflow/table coverage
  in `apps/server/src/demo-data*.ts`, bump `demoDatasetVersion` when fixtures
  change, and preserve the no-credentials/no-live-execution boundary. See
  [demo development](docs/demo-workspaces.md#adding-or-changing-features).
- Keep setup and usage documentation in `docs/`.
- Keep this repository private and PRs draft. Publishing commits use `[skip ci]`.
