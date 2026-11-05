# Live model and reasoning controls

Select a provider in Chat. **Per-turn reasoning** lists only current native
declarations or parameter-aware observations for that exact saved model,
endpoint, owner, credential and provider incarnation. **Provider default** always
preserves the saved configuration. Per-turn settings never edit those defaults.
Changing providers clears the current turn's overrides.

Open **Live model capabilities** and refresh native metadata. This performs a
bounded catalog read, not inference. Anthropic metadata can declare manual
thinking, disabled thinking and individual native/adaptive effort levels.
Gemini metadata can identify thinking support and output limits without
enumerating valid budget controls. OpenAI/compatible catalogs may contain only
model identity. Missing information stays unknown; model-name patterns are not
used to manufacture support.

## Optional synthetic proof

When metadata is insufficient, select one reasoning mode/effort and explicitly
approve **two fixed synthetic requests**. The first uses that setting; the second
uses an invalid value for the same parameter. Both can incur usage if a service
ignores validation. The dialog states the maximum output budget per request.
No customer records, conversation history, memory, custom instructions, external
tools or user-entered task-label text enter these requests.

An option becomes observed only when the endpoint specifically rejects the
invalid control and the accepted request returns matching native reasoning
telemetry. Positive reasoning tokens/native thinking blocks support an enabled
observation; explicit zero reasoning tokens are required for an off observation.
HTTP success alone, absent telemetry, unrelated HTTP 400 errors and ignored
parameters remain unknown. Authentication, quota, network, malformed-response
and output-limit failures remain real failed tasks, without a transport retry.

These are observations of parameter support, not guarantees of answer quality,
relative effort, thinking on every turn, future availability or live tenant
readiness. Native/adaptive effort is distinct from the application's bounded
manual token-budget mapping. Provider behavior can change after an observation.

## Lifetimes and explicit overrides

Discovery is an owner-private durable task with cancellation and restart
interruption handling. Only one discovery can run for one owned provider at a
time. Exact model/configuration creation, endpoint, credential ciphertext and
actual stored/environment-key fingerprints are checked before acquisition,
between the two probe calls and before atomic publication. No key or reasoning
text is returned in a capability record.

Observations expire after six hours. Refreshing another control does not renew
an older control or output-limit observation. Model/configuration/key changes or
delete/recreate invalidate the cache. Verified per-turn choices bind the current
snapshot and are rechecked at admission and before model steps. Metadata output
limits also constrain verified choices.

The explicit **unverified per-turn overrides** checkbox retains expert control
for opaque providers. Those choices are visibly unverified, keep exact target
binding and can be rejected or ignored by the provider. They do not update
observed support. Older API callers without a capability reference retain the
existing explicit-configuration behavior; they do not gain verified status.

API: `GET /api/v1/providers/:id/model-capabilities` reads the private current cache
without inference. Submit `workflow: "model-capabilities"` tasks with
`capabilityRequest.action: "metadata"` or an explicitly consented `"probe"`.
The shared contracts define exact binding, effort, mode and consent fields.

## Native protocol references

- [Anthropic model metadata](https://platform.claude.com/docs/en/api/models/retrieve)
- [Anthropic thinking and effort](https://platform.claude.com/docs/en/build-with-claude/thinking-steering-and-cost)
- [Gemini model metadata](https://ai.google.dev/api/models)
- [Gemini native usage metadata](https://ai.google.dev/api/generate-content)
- [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat)
