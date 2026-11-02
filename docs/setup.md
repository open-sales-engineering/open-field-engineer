# Setup and model providers

## Run locally

Install Node.js 26 or newer, then run:

```sh
npm ci
npm run dev
```

The development command builds Electron main/preload, starts Vite on
`127.0.0.1:5173`, and starts the desktop app. Renderer changes use HMR; restart
the command after changing `desktop/`. Closing the desktop app also stops its
development server. The renderer cannot run independently as a web app.

For a production build:

```sh
npm run check
npm start
```

## Add a model provider

Open **Settings > Add provider**. Choose a protocol, display name, API root,
chat-capable model ID, and credential source. Saving a provider does not make
a model request. **Test and list models** checks the model-list endpoint without
sending account data or generating tokens. Some endpoints paginate their model
lists or do not implement listing; model IDs can also be entered manually.

| Protocol | API root example | Authentication |
| --- | --- | --- |
| OpenAI | `https://api.openai.com/v1` | Bearer API key |
| OpenAI-compatible | Your server's `/v1` root | Bearer key, or no key |
| Anthropic | `https://api.anthropic.com/v1` | `x-api-key` |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta` | `x-goog-api-key` |

OpenAI and compatible providers use Chat Completions. Anthropic uses Messages;
Gemini uses Generate Content. Native tool-use blocks, Gemini thought signatures,
and compatible-provider reasoning content are retained within the current run.
Arbitrary model IDs are supported, but the model must support the selected API.
This does not imply support for every model exposed by a provider's list API.

Turn **Enable function calling** off for text-only models. In that mode,
playbooks and supplied account excerpts still work, but external connectors are
unavailable. The current output limit is 4,096 tokens per model request.

### Local model servers

Choose **OpenAI-compatible** and use the endpoint actually configured by your
model server, for example:

- Ollama: `http://127.0.0.1:11434/v1`
- LM Studio: `http://127.0.0.1:1234/v1`
- Another compatible server: its Chat Completions API root

Select **No key** only when the server accepts unauthenticated requests.
HTTPS is required for non-loopback endpoints. API roots cannot contain query
parameters, fragments or embedded credentials. Redirects are not followed.
Older Azure endpoints requiring query-string API versions or different
authentication headers are not supported by the generic Bearer adapter.

## Credential sources

**Local key** encrypts the credential through Electron's OS credential service
before writing ciphertext into SQLite. Saved values never return through IPC.
Editing a provider with a blank key field preserves its saved key. Removing a
provider removes its saved ciphertext; changing to environment/no-key mode also
removes it.

**Environment variable** reads the named variable in main only. For development,
copy `.env.example` to `.env.local` and fill the variables you need. The dev
command loads `.env.local`; Git ignores it. Do not prefix credentials with
`VITE_`, which is reserved for public frontend configuration.

Common names are `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, and
`OPENAI_COMPATIBLE_API_KEY`. Set environment variables before starting a
packaged app; `.env.local` is a development convenience, not packaged storage.

If OS encryption is unavailable, local-key saving fails explicitly. Linux's
plaintext `basic_text` backend is rejected; unlock/configure a secure OS keyring
or use environment credentials. There is no plaintext-key fallback.

## Optional connectors

No organization, repository, customer data, or external server is preconfigured.

For a **Streamable HTTP MCP** server:

1. Add its endpoint and optional Bearer token in Settings.
2. Discover tools and select up to 20 allowed names. No tool is allowed by default.
3. Enable the connector, then select it for an assistant run.
4. Review and approve each requested tool's exact arguments before execution.

The protocol client has no sampling, roots, or elicitation capabilities enabled.
Stdio, legacy SSE, OAuth, and task-only MCP tools are not supported in this
version. A server's read-only annotation is descriptive, not an enforcement
guarantee. Connect only trusted servers; an approved tool may change external
state. Changing/removing a selected connector cancels its active run.

For **GitHub Issues**, configure one repository in `owner/name` form and an
optional token. The API root defaults to the public issue service; enterprise
API roots can be entered manually. Only `GET` issue-list reads are exposed.
Pull requests are excluded, no write API is available, and no cross-repository
search occurs. Results cover the first 30 issue-list entries only; optional
query matching is local and not exhaustive.
