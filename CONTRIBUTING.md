# Contributing

Bug fixes, tests, docs, accessibility improvements and focused feature proposals
are welcome from contributors with repository access. Search existing issues
before opening a [bug report](.github/ISSUE_TEMPLATE/bug_report.yml) or
[feature request](.github/ISSUE_TEMPLATE/feature_request.yml). Discuss substantial
behavior changes before implementation. Do not make a private fork public.

Follow the [Code of Conduct](CODE_OF_CONDUCT.md). Report vulnerabilities through
the private process in [SECURITY.md](SECURITY.md), never an issue or ordinary PR.

## Development

Coding agents must read [AGENTS.md](AGENTS.md) before editing. Everyone should read
[architecture](docs/architecture.md), [development](docs/development.md) and
[environment isolation](docs/environments.md).

Use Node.js 26+, npm and isolated PostgreSQL 18. The [setup guide](docs/setup.md)
has the complete configuration and first-run commands. Restore with `npm ci`;
do not upgrade unrelated dependencies. Run:

```sh
npm run check
npm run test:clients
```

Tests use temporary databases, synthetic transport fixtures and hidden isolated
desktop profiles. Never use real customers, people, provider credentials or
production data. New data-bearing features must include coherent
[fictional demo fixtures and scenario assertions](docs/demo-workspaces.md#adding-or-changing-features).
Lint includes accessibility checks; also follow [ACCESSIBILITY.md](ACCESSIBILITY.md).

## Pull requests and review

Use a descriptive feature branch, keep the change focused, and preserve the
project's stack and ownership/privacy boundaries. Reuse existing helpers,
validated contracts and error handling. Add relevant tests and update docs in
`docs/`. Explain limitations and exact validation commands/results.

Open ordinary PRs as **draft**. A maintainer marks a PR ready for review when
it should be validated, which runs CI on that exact head. Ordinary commits omit
`[skip ci]`, because it would suppress that run. Do not push directly to the default branch, merge, publish a release,
change visibility or weaken protections without explicit authorization.
The [explicit full-release command](docs/releases.md) has a separate, approved
version-bump PR/merge policy; it is not permission to merge ordinary PRs.

Use the existing PR template. Address feedback on the current revision, not an
old CI run. PR CI uses strict readiness triggers and a
[PR-aware manual path](docs/development.md#ci-and-publication-contract).
Default review ownership is recorded in [CODEOWNERS](.github/CODEOWNERS);
the file does not itself change branch protections or authorize merging.
Do not toggle readiness or repository settings just to make checks pass.
Use `--no-gpg-sign` for automated commits and never add agent/tool attribution.

You remain responsible for [AI-assisted contributions](README.md#ai-policy).
There is no promised review turnaround, CLA or DCO introduced by this guide.
