# Architecture

The source is independently authored. The runtime uses native HTTP provider
protocols rather than a vendor-specific agent SDK or sign-in dependency.

```text
Sandboxed React renderer
    |
    | Named context-isolated preload operations
    v
Electron main
    +-- Zod-validated IPC boundary and sender-frame checks
    +-- SQLite workspace/configuration/ciphertext storage
    +-- OS credential service / environment resolver
    +-- Provider-neutral field harness
          +-- OpenAI / compatible Chat Completions
          +-- Anthropic Messages
          +-- Gemini Generate Content
          +-- Selected-account read tools
          +-- Explicitly selected MCP / issue connectors
```

## Ownership

`src/shared/` defines domain contracts and independent playbooks. `src/` owns
presentation and UI state. `desktop/` owns database access, network calls,
credentials, run lifetime and tool approvals. `desktop/preload.ts` exposes a
fixed operation list, not arbitrary IPC, filesystem, environment or shell access.

The window uses context isolation, a sandbox, disabled Node integration, and
web security. Main admits requests from that window's main frame only.
Navigation/popups/webviews and permission requests are blocked. Markdown does not
execute HTML; remote images are not loaded, and external HTTP(S) links open only
through an explicit user action.

## Database and mutations

Node's built-in `node:sqlite` avoids third-party native database bindings.
The version-1 schema contains accounts, account-linked entries, provider and
connector configurations, encrypted credentials, and a monotonic revision.

Records are validated when written and read. Account references are checked and
SQLite foreign keys cascade linked deletion. Each mutation is transactional;
assistant output and its optional playbook artifact commit together. Main
returns full revisioned app snapshots, including configuration metadata, for
every workspace/configuration mutation and completed run. Renderer refuses to
replace newer state with an older response. Partial workspace responses cannot
advance the UI revision while leaving provider or connector settings stale.

The database uses WAL, foreign keys, full synchronous writes and secure-delete
mode. Database files are created with restrictive permissions where the OS
supports them. User data is kept in Electron's platform-specific user-data
directory under the app name. `OFE_PROFILE_DIR` overrides that directory only
when supplied as an absolute path, useful for isolated tests or dev profiles.
Never point it at a source tree or an unrelated application's profile.

The database is not encrypted as a whole. See [privacy](privacy.md).

## Provider normalization

Providers accept a common text transcript and tool schema and return normalized
text/tool calls. Adapters preserve native Anthropic blocks, Gemini thought
signatures, and compatible-provider reasoning fields during multi-step runs.
Credentials are placed in headers, never URLs or prompts.

Requests reject redirects, validate response shapes, cap JSON responses at 1 MB,
and distinguish authentication, quota, network, malformed response and truncated
output errors. Provider error bodies and unknown exception text are not exposed
or logged. There are no success-shaped error fallbacks or automatic cross-provider
retries.

## Harness boundaries

Local tools close over the selected account's snapshot and do not accept a
caller-chosen account ID. Unselected accounts and their records are unavailable.
No selected account means no local workspace context or local tools.

External tools are selected by saved connector ID. MCP names must also be
explicitly allowed. Internal aliases map model tool names to actual server
tools; approval displays the actual tool name and exact arguments. Every
external execution waits for a single-use, run-bound user approval. Server
annotations never grant authority.

Budgets are six model steps, 12 total tool calls, a five-minute run deadline,
90 seconds per model call, 30 seconds per connector/model-list request, and
60 seconds for approval. Initial context is limited to 64 KB, accumulated
transcript/evidence to 180 KB, and tool-result excerpts to 16,384 bytes.
Truncation and partial issue-list coverage are explicitly marked.

Only the most recent 20 conversation messages are included in a model request;
the saved conversation retains up to 200 messages. Start a new conversation
when full. Cancellation guards completion and is checked after network/tool
awaits. Connector cleanup finishes before response persistence; cleanup failure
is surfaced and no completed result is committed.
