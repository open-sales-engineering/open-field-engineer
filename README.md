<img src="apps/web/public/sunflower.svg" alt="Open Field Engineer sunflower" width="72">

# Open Field Engineer

[![CI](https://github.com/open-sales-engineering/open-field-engineer/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/open-sales-engineering/open-field-engineer/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[Website](https://open-sales-engineering.synctune.it) · [Docs](docs/README.md) · [Contributing](CONTRIBUTING.md) · [Report a problem](https://github.com/open-sales-engineering/open-field-engineer/issues/new/choose)

![Workbench overview with synthetic customer, engagement and next-step fixtures](docs/ui-evidence/screenshots/003-overview.png)

*Synthetic UI gallery, captured November 2026. No live tenant or customer data.*

A specialized harness and superapp for pre- and post-sales work, customer
engineering, forward deployed engineering and product. Keep customer work,
evidence, calendars and reviewed AI drafts together, connected to the tools
your company already uses. It is provider-neutral and process-neutral: no
sales methodology, stage model or vendor is assumed. An independent TypeScript
app with an Express/PostgreSQL server, React web client and thin Electron shell.
Bring your own model provider or compatible local endpoint.

[Quickstart](#quickstart) · [Why](#why-open-field-engineer) · [How it works](#how-it-works) · [Configuration](#get-started--configuration) · [Features](#features) · [Documentation](#documentation) · [AI policy](#ai-policy) · [Contributing](#contributing) · [Security](#security) · [License](#license)

## Quickstart

Source setup requires Git, Node.js 26+, npm and working Docker Compose. There is no assumed public installer, app-store listing or Homebrew tap.

```sh
git clone https://github.com/open-sales-engineering/open-field-engineer.git
cd open-field-engineer
npm ci
npm run dev:config
npm run dev:database
npm run db:migrate
npm run dev
```

Open `http://127.0.0.1:5173`. Fresh dev installs use `admin` / `admin` and require
a password change before workspace access. Existing profiles/accounts keep their
login. Choose **Create demo workspace** for editable fictional data.
Development never selects the production database/profile.
See [setup](docs/setup.md), [demo data](docs/demo-workspaces.md) and
[troubleshooting](docs/troubleshooting.md).
See [feature adoption settings](docs/feature-settings.md) for automatic graduated
features and separate experimental opt-ins.
Older prototype databases need the
[explicit post-merge baseline reset](docs/environments.md#prototype-baseline-reset).

## Why Open Field Engineer

Keep evidence and the next decision in one place without tying the workbench to
a model vendor. Research is scoped, external calls require exact approval, and
durable server jobs survive closing a browser or desktop client.

## How it works

The server owns identity, PostgreSQL, credentials, integrations and jobs. Both
clients use the same authenticated HTTP API. The desktop adds bounded local
file access, encrypted read-only offline recovery and authenticated native
updates, not a second backend. [Architecture](docs/architecture.md).

## Get started / configuration

Describe your company in Settings, then configure models and permitted sources.
OpenAI, Anthropic, Gemini and OpenAI-compatible endpoints are supported. API
operations coexist with MCP; API failures never silently retry through MCP.
Start with [setup](docs/setup.md), [integrations](docs/integrations.md) and
[separate environments](docs/environments.md).

## Features

- Customers, opportunities, calls, demo records, tickets and reviewed follow-ups.
- [Role-tailored](docs/personal-workspace.md#roles) labels, navigation and overview
  for field, customer and forward deployed engineers, success, support,
  software engineering and product.
- Your own [stages and engagement types](docs/customer-data.md#stages-and-engagement-types);
  no built-in sales cycle or qualification framework.
- A tiered [connector directory](docs/connector-directory.md) of vendor MCP
  servers (GitHub, Google Workspace, Microsoft 365, Salesforce, HubSpot,
  Atlassian, Vanta, Expensify and more) with automatic OAuth sign-in where
  the vendor supports it.
- [Sign in once](docs/connector-directory.md#stay-signed-in): connections renew
  themselves on use until the service or your organization ends the sign-in,
  with per-connection token headers, extra headers and OAuth options.
- Source-backed RFI/RFPs, writing, release intelligence and private Career/memory.
- Calendars, reminders and cancellable background work with per-call approval.
- Owner-private fictional demo workspaces with explicit reset and coverage guards.
- Device preferences, private rotated logs, verified archive updates and recovery.

## Documentation

[User and developer index](docs/README.md) · [Desktop installers](docs/distribution.md) ·
[Release operations](docs/releases.md) · [Privacy and limits](docs/privacy.md).

## AI policy

You are responsible for everything you contribute, including AI-assisted code,
docs and assets. Review and test it. Be able to explain what it does and why it
is needed. No tool-generated contribution is exempt from human review.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md), [AGENTS.md](AGENTS.md),
[accessibility guidance](ACCESSIBILITY.md) and the
[Contributor Covenant 3.0 Code of Conduct](CODE_OF_CONDUCT.md).
Release publication remains a maintainer decision.

## Security

Report vulnerabilities privately through [SECURITY.md](SECURITY.md), not issues.
For ordinary help, read [SUPPORT.md](SUPPORT.md).

## License

[MIT](LICENSE). Third-party notices retain their own licenses; the Code of
Conduct separately retains its Contributor Covenant attribution and CC BY-SA 4.0 notice.
