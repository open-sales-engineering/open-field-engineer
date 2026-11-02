# Open Field Engineer

A provider-neutral desktop harness and workbench for pre-sales and post-sales
engineering. Independently written with Electron, React, TypeScript and Vite.

Manage accounts, opportunities, engagement notes and next steps. Use reusable
discovery, demo, evaluation, follow-up, handoff, adoption, renewal and RFI
playbooks. Keep conversations and reviewable drafts in a local SQLite workspace.

Bring OpenAI, Anthropic, Gemini, or an OpenAI-compatible endpoint, including
local model servers. No vendor sign-in or proprietary agent runtime is required.
Optional MCP and issue connectors start disabled and require explicit tool
permissions and per-call approval.

```sh
# Node.js 26+
npm ci
npm run dev
```

- [Setup and provider keys](docs/setup.md)
- [Using the workbench](docs/workflows.md)
- [Architecture and safety boundaries](docs/architecture.md)
- [Development, checks and packaging](docs/development.md)
- [Privacy and current limits](docs/privacy.md)

Licensed under [MIT](LICENSE). This is an initial independent implementation,
not a migration of another application's source, profiles or integration setup.
