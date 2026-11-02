# Privacy and current limits

There is no telemetry, tracking script, automatic account discovery or background
cloud sync. The app starts empty. Providers and connectors are user-configured
and no internal organization, repository or proprietary enterprise endpoint is
baked in.

## Local and remote data

Accounts, notes, opportunities, tasks, conversations, drafts and configuration
are stored locally in SQLite. The database is **not encrypted as a whole**.
Use OS full-disk encryption and normal profile permissions. Logical deletion is
not a guarantee of forensic erasure from storage, journals or backups.

API credentials use the OS credential service before being stored as ciphertext,
or are read from environment variables without persistence. The UI receives
credential availability, not saved values. There is no plaintext fallback.
Do not put credentials in account notes, prompts, labels, endpoints or exports.

Remote model requests contain the prompt and selected account context. Provider
privacy, retention and billing policies apply. If you require offline processing,
use a genuinely local compatible model server and leave external connectors off.

Selecting an external connector authorizes connecting to that endpoint and
discovering its allowed tools for the run. Executing a tool still requires
approval of its exact arguments. Approved tools may transmit data or change
external state. Local account scoping does not impose a universal account filter
on arbitrary third-party MCP tools; review their arguments and permissions.
Approved external effects are not rolled back on cancellation/failure, and this
initial implementation does not provide a separate durable external-action
audit queue. Check the target system before repeating write-capable calls.

Provider failure responses and unknown exception details are not echoed into
logs or the UI because they may contain tokens or source data. Main logs
operation/error codes and categories. Expected failures include actionable
user-facing messages.

## Exports and recovery

**Export workspace** writes a user-selected JSON file containing workspace
records, including notes/conversations/drafts. It excludes provider/connector
configuration and credentials. Treat the file as sensitive, unencrypted data.
**Export Markdown** writes the selected draft only.

Automated restore/import UI and database encryption are not included in this
initial version. For full-profile backups, close the app and back up its
user-data directory using your normal encrypted backup process. Preserve the
SQLite database and any journals together. OS-bound encrypted credentials may
need replacing on another device.

## Scope of this initial implementation

- Local manual account/pipeline/engagement/next-step management.
- Eight reusable sales playbooks and scoped provider conversations.
- Direct OpenAI, compatible, Anthropic and Gemini protocols.
- Selected Streamable HTTP MCP tools and one-repository issue reads.
- Reviewable local drafts and explicit exports.

This is not feature parity with another application. CRM synchronization,
calendar/email automations, document-vault watching, background ingestion,
OAuth connectors, stdio/legacy SSE/task-based MCP, team collaboration, model
streaming, auto-updates, and signed installers are not implemented.

Model output may still be inaccurate. Source references show supplied context,
not independent verification. Always review technical claims, commitments,
customer-facing drafts and external tool arguments before using them.
