# Contributor guide

This is an independently written, provider-neutral desktop app. Keep examples,
prompts, defaults and integrations organization-neutral. Do not add proprietary
source, internal project references, credentials or real customer data.

See [architecture](docs/architecture.md) and [development](docs/development.md).

- Electron main owns SQLite, network access, credentials and tool approvals.
- Preload exposes named operations only. Validate all inputs in main.
- Renderer is sandboxed. It never reads saved keys or executes tools directly.
- Workspace mutations are transactional and return a revisioned snapshot.
- External tool execution requires approval for that exact run and call.
- Preserve cancellation, account scope and explicit failure states.
- Run `npm run check` and `npm run test:desktop` before submitting code.
- Tests use temporary profiles and synthetic fixtures, never live credentials.
- Keep setup and usage documentation in `docs/`.
