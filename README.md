# Open Field Engineer

A provider-neutral harness and super app for pre-sales and post-sales work.
An independent TypeScript monorepo with a shared Express/PostgreSQL backend,
React web client and thin Electron desktop client.

Manage company offerings and pricing, customers, Zendesk tickets, career evidence, CRM enrichment, calls,
manual demo records, transcripts, Markdown knowledge, follow-ups, feedback,
releases, calendars, reminders, RFI/RFPs and source-backed CFP research.
Research across permitted MCP tools with durable tasks and scoped memory.

Bring OpenAI, Anthropic, Gemini, or an OpenAI-compatible endpoint, including
local model servers. No vendor sign-in or proprietary agent runtime is required.
Slack, GitHub, Zendesk and Salesforce have native API operations; custom JSON REST and MCP
connections coexist with API-first operation pairings and exact per-call approval.
Slack and GitHub also have MCP presets. Team login supports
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
the private `.env.development.local` file. Development never uses the production
profile. See setup for production deployment and desktop use.

- [Setup and provider keys](docs/setup.md)
- [Separate development and production databases](docs/environments.md)
- [Fictional demo workspace and reset](docs/demo-workspaces.md)
- [Using the workbench](docs/workflows.md)
- [Company context, call topics and product pricing](docs/company-configuration.md)
- [API-first integrations and MCP](docs/integrations.md)
- [Reviewed source discovery and imports](docs/discovery.md)
- [Native CRM teams and reviewed issue publication](docs/native-account-actions.md)
- [Native mailbox discovery, reply evidence and reviewed drafts](docs/native-mailboxes.md)
- [Native Slack/Teams request discovery and private triage](docs/native-chats.md)
- [Durable multi-source reminder admission and diagnostics](docs/source-admission.md)
- [Native commercially scoped recorded-call recovery and scouting](docs/native-recorded-calls.md)
- [External drafting evidence and public service incidents](docs/generation-sources.md)
- [Proactive native calendar-led meeting preparation](docs/proactive-preparation.md)
- [Reflection writing and scoped memory](docs/career-memory.md)
- [Portable workflow skills and private legacy memory review](docs/portable-workflows-memory.md)
- [Customer catalogs, CSV imports and workbooks](docs/customer-data.md)
- [Calendar corrections and reviewed meeting imports](docs/calendar-workflows.md)
- [Personal navigation, setup, shortcuts and notifications](docs/personal-workspace.md)
- [Reviewed writing, private Chat purposes and app help](docs/writing-research.md)
- [Default semantic Chat source planning](docs/semantic-source-planning.md)
- [Live model capabilities and consented reasoning probes](docs/model-capabilities.md)
- [Release values, metadata, queues and suppression](docs/release-intelligence.md)
- [Recorded event dimensions and linked analytics](docs/recorded-analytics.md)
- [Private reminder bulk actions and workflow timelines](docs/reminder-timeline.md)
- [Server Vault archive, links and background synchronization](docs/vault-management.md)
- [Native local folders, editors and attachment relinking](docs/native-files.md)
- [Native encrypted profiles, OS locking and offline recovery](docs/native-protection-recovery.md)
- [Authenticated native updates and signed installer lifecycle](docs/native-signed-updates.md)
- [Source-safe rotating logs and runtime recovery checks](docs/operations-diagnostics.md)
- [Protected Linux/LUKS deployment and whole-state recovery](docs/operator-storage-recovery.md)
- [Call-note scaffolds and periodic action/feedback ingestion](docs/note-ingestion.md)
- [Recorded daily priorities, wrap-up and return windows](docs/daily-briefs.md)
- [Live native account baselines and observed change history](docs/live-account-baselines.md)
- [Native attended-meeting wrap-up and original-note backfill](docs/native-daily-wrap-up.md)
- [Live multi-source private return reviews](docs/live-return-sources.md)
- [Native issue/PR responsibilities and feedback resolution checks](docs/native-github-work.md)
- [Architecture and safety boundaries](docs/architecture.md)
- [Development, checks and packaging](docs/development.md)
- [Privacy and current limits](docs/privacy.md)
- [Functionality coverage and full UI evidence](docs/functionality-coverage.md)

Contributing: read [the contributor guide](AGENTS.md). Licensed under
[MIT](LICENSE). No proprietary source or existing application profile is imported.
