# Using the workbench

The app starts empty. No accounts, example customer data, or integration profiles
are seeded, imported, or discovered automatically.

## Keep an engagement working set

1. Add an account with its goals, industry, website and technical context.
2. Add opportunities and record the next decision, stage, amount/currency and
   optional target close date.
3. Capture discovery, demo, evaluation, handoff, adoption or renewal notes.
4. Add next steps, optionally associate them with an account, and mark completed
   work done. Personal next steps can remain unassociated.

The **Working account** selector filters pipeline, engagements, next steps and
drafts. It also defines the assistant's local data scope. **All local records /
no assistant account** is a local overview, not permission to send every
account to a model.

## Run a playbook

Choose a playbook in Overview or Field assistant. Select a provider, choose a
working account when grounding is needed, and describe the desired focus.
Clicking **Run assistant** sends the request and selected account excerpts to
that provider. Remote providers may charge for generation.

| Pre-sales | Post-sales |
| --- | --- |
| Discovery brief | Follow-up draft |
| Demo plan | Delivery handoff |
| Evaluation plan | Adoption review |
| RFI answer | Renewal brief |

The harness supplies scoped context and can read more of the selected account
through local tools. It never exposes another account through these tools.
Prompts ask the model to distinguish evidence, assumptions, proposed actions
and gaps, but they are not a guarantee of factual accuracy.

Completed playbook output is saved in **Drafts** with provider/model metadata and
references to supplied source records. These references describe supplied
evidence, not proof that every output claim is correct. Open source references
to inspect record IDs; review the original account/engagement notes before
relying on the draft.

Drafts can be edited locally, copied, exported as Markdown, or deleted.
Nothing is sent as email or posted to an external system by saving a draft.
Always review customer-facing drafts, technical claims and commitments.

## Conversations, approvals and cancellation

Conversations are saved locally and bound to their original account scope.
Changing the working account starts a new conversation context. Freeform
conversations are retained without automatically creating playbook drafts.

A run uses a frozen snapshot. One run is allowed at a time; navigation and
account selection are paused while it runs. Select only the connectors needed
for that run. External calls display the connector, actual tool name, and exact
JSON arguments. Approval applies to that run/call only and expires after
60 seconds. Denial stops the run instead of pretending the tool succeeded.

**Cancel run** aborts pending requests/approvals and disconnects connectors.
It cannot undo an already approved external action; external effects may persist
even if subsequent generation fails. Review the target system before retrying a
write-capable tool.
Deleting context records, changing/removing an active provider/connector,
reloading, closing the window, or quitting also cancels affected work.

Failed/cancelled generation retains the admitted user message but does not save
an assistant response or new completed draft. Preflight validation failures do
not create a conversation; the composer preserves the request for correction.
A successful response and its
playbook draft are committed together in one database transaction.
