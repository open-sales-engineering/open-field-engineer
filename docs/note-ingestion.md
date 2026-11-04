# Call-note scaffolds and periodic ingestion

Edit **AI customization > Call-note Markdown scaffold** to save an owner-private
template, up to 20,000 characters. Supported literal placeholders are
`{{callTitle}}`, `{{customerName}}`, `{{callDate}}`, `{{callType}}` and `{{topic}}`.
No template code, shell commands or external includes execute.

In a call workspace, **Create call-note scaffold** renders the saved template,
commits the customer-bound document and call link atomically, and projects
`call-notes/<call-id>.md` into the authorized server vault. Existing notes or
external files are never replaced. Creating a scaffold explicitly shares its
rendered content with that workspace, even though the template preference is
private. Edit the resulting note in Note Vault or synchronize authorized
external Markdown changes.

In **Note Vault > Call-note action and feedback ingestion**, select a model,
the current note or all eligible workspace notes, and either or both extraction
workflows. Run immediately or explicitly enable a recurring private schedule.
The same server scheduler persists admission identities across restarts. Pause
future runs in Reminders and scheduling; cancel active jobs in Server tasks.

## Source and outcome boundaries

- Only projected, unarchived notes with exactly one completed, same-customer
  call binding qualify. Unchanged generated scaffolds and non-completed calls
  are skipped. Ambiguous or missing bindings are reported, not guessed.
- Notes remain saved-note sources. Ingestion never manufactures a transcript,
  meeting, attendance claim, email, issue or completed action.
- Tool-free generation must return exact, meaningful quotes from the captured
  note. Source/customer links, content hash, document version, cancellation
  and task lease are checked again before each atomic result commit.
- Follow-ups remain Pending with unchecked tasks; product feedback remains
  Draft. Each result retains its original quote and captured note version/hash.
  Later note edits do not turn historical quotes into current evidence.
- Independent workflow receipts include document identity and content hash.
  A successful follow-up extraction does not suppress feedback extraction.
  Failed or invalid outputs do not consume receipts. Changed notes qualify
  again, while identical quoted/title items are deduplicated.
- Each run handles at most 20 changed notes and lasts at most five minutes.
  Already processed documents are filtered before the limit, so older changed
  sources are not starved by newer processed files.
- Optional partial-source admission retains verified per-source commits,
  reports each failure and creates an owner-private warning. Cancellation
  always stops the remaining work; earlier committed drafts remain available.

Native editor/folder selection and automatic external transcript acquisition
are separate capabilities; this workflow reads only the server-authorized
vault. No real tenant readiness is implied by synthetic model fixtures.
