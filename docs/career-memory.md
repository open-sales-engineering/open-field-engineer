# Reflection writing and scoped memory

Career answers autosave after a short pause and flush to their original
period/question when navigating. Previous/next controls move between questions;
word counts describe the current text. Concurrent edits are rejected by version,
and a failed/conflicted save preserves the draft with explicit retry/reload
controls. Private snapshot revisions prevent older responses from replacing
newer Career state.

Generated answers remain proposals. **Refine this current draft** includes the
edited proposal, its original question, selected private evidence and saved
answer. A reviewed or changed parent blocks stale refinement. Successful
refinement replaces the pending proposal, not the committed answer. Applying
remains an explicit action.

**Export saved reflection answers** includes committed answers only. It excludes
evidence bodies, pending proposals, goals and impact records. Full private
notebook export remains a separate action.

Impact capture includes completed calls/tasks, past field events, reviewed
feedback and sent/replied follow-ups created by the owner. It records existing
facts, not inferred impact. Source tombstones prevent recapture after deliberate
deletion. The private attribution history retains source/goal associations and
detachment actions.

Weekly drafting accepts an IANA timezone and explicitly selected, dated private
evidence imported from reviewed sources. The Monday-Sunday week must be fully
completed in that timezone. Every bullet still cites saved evidence from that
week; memory cannot substitute for dated evidence.

## Private Markdown and catch-up

Committed impact records are mirrored to
`OFE_DATA_DIR/workspaces/<workspace>/private/<owner>/career/impact-ledger.md`;
saved weekly drafts use `weekly/YYYY-MM-DD.md` under that private root. These
files never enter the shared Note Vault. Historical recovery changes Markdown
only, not saved answers, impact facts or contribution points.

External edits create a conflict instead of being silently overwritten. The
Career file panel shows current disk hashes and bounded history previews.
Explicit recovery requires the reviewed file-state version and current disk
hash; a new edit or changed committed records rejects that recovery. Replacement
uses a displaced-file journal and exclusive installation so late edits are
preserved too. Journals survive a failed database commit and are imported into
private history before cleanup on a subsequent projection/recovery. Storage
failures explicitly report that records were saved but the projection failed.
Symbolic links and files larger than 1 MB are rejected.

The weekly tab can queue up to eight completed, evidence-backed weeks starting
at the selected Monday in the selected IANA timezone. The persistent private
queue coalesces repeated requests and reuses normal durable job admission.
Each week stops after a saved source-cited draft or three admitted attempts;
exhausted weeks require an explicit retry. The UI lists unbatched/blocked weeks
and provider errors. Catch-up uses committed private Brag evidence, not external
tools or customer context. The regular weekly scheduler remains separate.

## Original-source detachment and native private evidence

When an original call/task/artifact/event/feedback/follow-up disappears, the
owner's next Career access reconciles only their private associations. Saved
impact text remains an explicitly labelled retained manual fact. Linked goal
contributions detach without losing their recorded points, source/goal audit
events append once, and the private Markdown ledger refreshes. Detached facts
cannot silently become live evidence or automatic weekly/catch-up inputs.
Original deletion is checked again before committing generated weekly output.

The Evidence/Weekly tabs provide a separate dated private acquisition workflow:
connected native calendar records, explicitly selected original native mailbox
cache, and reviewed private Career source profiles. Generic source reads retain
exact call approval/API-first routing; native reads retain their domain OAuth
grants. A 31-date window, 80-item/512 KB preview and private thirty-minute
review lifetime bound acquisition. Partial sources require an explicit opt-in
and display individual failures, never an empty success.

Acquired items are private proposals until individually reviewed into the
evidence library. Calendar invitations and incoming requests are labelled
context, never attendance, ownership, completion or impact proof. Dated reviewed
sources can be explicitly selected for completed-week generation in the chosen
IANA timezone; insufficient evidence fails rather than inventing five bullets.
No acquired context automatically creates a Brag/impact fact.

Existing private sources are version-bound, require explicit replacement and
preserve user edits against stale application. Native owner epochs/profile
targets are rechecked. Previously removed sources require explicit recapture.
Ordinary edits retain provenance and are labelled user-edited, not unchanged
native text. Source edits/imports project `evidence-ledger.md` under the same
owner-private Career root, with the same external-write history/recovery
protections as the impact/weekly files. This is never the shared Note Vault.

## Memory policy

Settings supports purpose retention and per-source retention/caps. Blank
per-source retention inherits the purpose policy; the default is 400 unpinned
facts per type. Pinned facts survive eviction while their source exists.
Expiry/cap suppressions prevent unchanged sources from immediately reappearing.
Deliberate forgetting remains stronger than ordinary source updates.

Completed field events and user-authored context from completed research
conversations can be captured. Unreviewed model assertions are not promoted to
facts. Multi-customer event evidence is not injected into an individual
customer's context.

Call preparation, transcript follow-up/feedback extraction, RFI answers and
private Career/weekly drafts automatically recall bounded memory. Workflows use
only their own purpose and customer scope. Private Career preferences never
enter customer work. Recalled history/preferences remain secondary context:
transcript quotes and current RFI citations must still prove every required
claim. Disabling memory disables capture and recall without erasing saved
entries; use Forget for deletion/suppression.
