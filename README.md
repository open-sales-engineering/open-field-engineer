# Open Field Engineer

A provider-neutral harness and super app for pre-sales and post-sales work.
An independent TypeScript monorepo with a shared Express/PostgreSQL backend,
React web client and thin Electron desktop client.

Manage customers, Zendesk tickets, career evidence, CRM enrichment, calls,
transcripts, Markdown knowledge, follow-ups, feedback, releases, calendars,
reminders, RFI/RFPs and source-backed CFP research.
Research across permitted MCP tools with durable tasks and scoped memory.

Bring OpenAI, Anthropic, Gemini, or an OpenAI-compatible endpoint, including
local model servers. No vendor sign-in or proprietary agent runtime is required.
Slack and GitHub have built-in MCP presets. Generic integrations require
discovery, tool selection and exact per-call approval. Team login supports
password accounts and registered OpenID Connect/SSO.

```sh
# Node.js 26+ and Docker Compose
npm ci
npm run dev:config
npm run dev:database
npm run db:migrate
npm run dev
```

Open `http://127.0.0.1:5173`. Read the generated bootstrap login locally from
the private `.env.local` file. See setup for container deployment and desktop use.

- [Setup and provider keys](docs/setup.md)
- [Using the workbench](docs/workflows.md)
- [Architecture and safety boundaries](docs/architecture.md)
- [Development, checks and packaging](docs/development.md)
- [Privacy and current limits](docs/privacy.md)

Contributing: read [the contributor guide](AGENTS.md). Licensed under
[MIT](LICENSE). No proprietary source or existing application profile is imported.
