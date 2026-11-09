# Functionality coverage and UI evidence

Open Field Engineer 0.2.0 / code snapshot `eb8b7453aa4f39e34f9cd1a5ea1b19079477f3b0`.
Reference functional contract: local desktop reference 0.0.12, reviewed read-only.
Generated 2026-11-04. This report is independently written in provider-neutral terms.

## Result

**This is not 1:1 parity.** 191 full, 0 partial, 1 missing and 6 intentionally excluded capability bundles total **198** reference bundles. 14 independent enhancements are reported separately and do not inflate reference coverage.

The implementation assignment excludes **UX-02 (dashboard widget/layout customization)** in addition to the six organization-specific exclusions. Of the original 118 in-scope partial/missing bundles, 118 are now full and 0 remain partial/missing. The matrix states those remaining differences explicitly; generic connectors, fixture-only tenancy and visible menus are not completion claims.

| Classification | Count |
| --- | ---: |
| Full equivalents | 191 |
| Partial foundations | 0 |
| Missing equivalents | 1 |
| Intentionally excluded assumptions | 6 |
| Reference inventory total | 198 |
| In-scope reference bundles | 191 |
| Outside this assignment, still classified in the reference inventory | 1 |
| Original in-scope gap bundles | 118 |
| Resolved original gap bundles | 118 |
| Remaining original gap bundles | 0 |
| New/extended capabilities, separate from the denominator | 14 |
| Captured UI surfaces | 176 |
| App destinations represented | 24 |
| Separate privileged operator destination | 1 |

## Method and evidence limits

A normalized inventory of the local reference application's documented functional contract and visible feature registry. Counts are capability bundles, not lines of code, buttons, or a certification of live vendor integrations. Reference implementation text, prompts, assets and organization-specific identifiers are not redistributed.

Each row counts one independently reviewable user outcome or closely related control bundle, not every implementation detail. Full means an equivalent outcome, not identical architecture or pixels. Partial is never treated as full. No weighted percentage or invented overall completion score is used. Missing and intentionally omitted features have no fabricated screenshot.

The reference inventory covers its documented feature families and visible feature registry. It is not a certification of the reference build or a mathematically exhaustive count of all source functions. Private source text, identifiers, prompts and assets are not included. The independent app was inspected directly, including gaps where backend support has no equivalent UI.

All 176 PNGs come from running production web/native/operator builds with isolated synthetic database/model/source fixtures. Every current app destination is represented, with significant nested editors, review dialogs and configuration surfaces. The 1 separate operator destination is not ordinary workspace/admin access. There were zero uncaught page errors and zero live external tenant requests. Calendar/native-OS/Linux/Compose responses use explicit transport adapters, not live vendor sign-in, actual signing or a real encrypted-host deployment. Screenshots prove rendered states and controls, not production tenancy, licensing or every behavioral edge case.

## Neutrality check

First-party tracked source, documentation and generated report text were checked for inherited private-project/process references and company-affiliation claims. An obsolete repository-specific test string was replaced with a neutral preset-shape assertion. The project remains independently authored and provider-neutral. Optional issue/service integrations, public API documentation, hosting URLs and required dependency/license metadata are not assertions of affiliation. No reference implementation code, prompts, screenshots or private catalogs are redistributed.

## Largest remaining gaps

No partial/missing bundles remain within the confirmed implementation scope. Dashboard customization (UX-02) and the six organization-specific exclusions remain outside it.

## Coverage by family

| Family | Full | Partial | Missing | Excluded | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Workspace navigation and first-run experience | 9 | 0 | 1 | 0 | 10 |
| Customers, catalogs and fiscal scope | 12 | 0 | 0 | 0 | 12 |
| CRM enrichment and commercial data | 10 | 0 | 0 | 0 | 10 |
| Calls and transcripts | 11 | 0 | 0 | 0 | 11 |
| Daily priorities, wrap-up and return briefs | 8 | 0 | 0 | 0 | 8 |
| Customer follow-ups | 16 | 0 | 0 | 0 | 16 |
| Product feedback | 8 | 0 | 0 | 0 | 8 |
| Release intelligence | 11 | 0 | 0 | 0 | 11 |
| Work week and calendar actions | 13 | 0 | 0 | 0 | 13 |
| Note Vault and call preparation | 12 | 0 | 0 | 0 | 12 |
| Private reflections | 9 | 0 | 0 | 0 | 9 |
| Impact ledger, goals and weekly output | 9 | 0 | 0 | 0 | 9 |
| Questionnaires and evidence-backed answers | 8 | 0 | 0 | 0 | 8 |
| Persistent memory | 11 | 0 | 0 | 0 | 11 |
| Research chat and model controls | 13 | 0 | 0 | 0 | 13 |
| Events and analytics | 8 | 0 | 0 | 0 | 8 |
| Personal reminders and scheduling | 10 | 0 | 0 | 0 | 10 |
| Desktop, data protection and operations | 13 | 0 | 0 | 0 | 13 |
| Deliberately omitted organization-specific assumptions | 0 | 0 | 0 | 6 | 6 |

## Classification definitions

- **Full:** Implemented equivalent user outcome in the independent architecture; not a claim of identical source, pixels or vendor tenancy.
- **Partial:** A usable foundation exists, but named behavior, automation, UI or source-specific controls remain incomplete.
- **Missing:** No dedicated equivalent implementation was found. Generic tools or a visible menu do not count as completion.
- **Excluded:** Deliberately not carried forward because the behavior depends on one organization's defaults, private sources or runtime assumptions.

## UX: Workspace navigation and first-run experience

Independent-app source evidence: `apps/web/src/navigation.ts`, `apps/web/src/components/SidebarNavigation.tsx`, `apps/web/src/components/PersonalPreferences.tsx`, `apps/web/src/components/ExperienceControls.tsx`, `apps/server/src/experience.ts`, `apps/web/src/App.tsx`.

UI evidence: [overview](ui-evidence/screenshots/003-overview.png), [appearance-light](ui-evidence/screenshots/070-appearance-light.png), [appearance-dark](ui-evidence/screenshots/071-appearance-dark.png), [personal-navigation](ui-evidence/screenshots/110-personal-navigation.png), [guided-setup](ui-evidence/screenshots/111-guided-setup.png), [product-tour](ui-evidence/screenshots/112-product-tour.png), [notification-center](ui-evidence/screenshots/113-notification-center.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| UX-01 | Overview of recorded work and next actions | Full | Recorded metrics, next steps, recent completed engagements and reusable playbooks. |
| UX-02 | User-configurable dashboard widgets and layouts | Missing | Explicitly outside this implementation assignment. Overview remains fixed; dashboard drag/resize, per-widget controls and persisted layout editing are not added. |
| UX-03 | Grouped navigation | Full | Owner-private versioned destination/group rename, ordering, hiding and regrouping, with protected Overview/Chat/Settings access. |
| UX-04 | System/light/dark appearance | Full | Early theme bootstrap, saved switch, system reset and cross-tab/system updates. |
| UX-05 | Guided first-run workspace setup | Full | Persisted role/model/source setup steps, explicit model-free continuation, skip/resume and no fabricated customer records. |
| UX-06 | Replayable contextual product tour | Full | Replayable anchored walkthrough with persisted progress, safe navigation and no external source calls. |
| UX-07 | Searchable settings navigation | Full | Section/control terminology search and keyboard-accessible section links. |
| UX-08 | Configurable application keyboard shortcuts | Full | Owner-private normalized navigation shortcuts with duplicate/reserved-combination validation; inputs and dialogs are excluded. |
| UX-09 | Feature-specific settings shortcuts | Full | A feature-to-settings section registry preserves the destination and current workspace scope. |
| UX-10 | Persistent notification center and actionable error history | Full | Owner-private grouped info/warning/error history, read/dismiss/restore/export and configurable toast countdown; background task/source failures persist without an open client. |

## CUS: Customers, catalogs and fiscal scope

Independent-app source evidence: `packages/contracts/src/index.ts`, `apps/server/src/catalog.ts`, `apps/server/src/customer-data.ts`, `apps/server/src/spreadsheet.ts`, `apps/server/src/competitors.ts`, `apps/server/src/meetings.ts`, `apps/web/src/components/RecordEditor.tsx`, `apps/web/src/components/CustomerDataTools.tsx`.

UI evidence: [accounts](ui-evidence/screenshots/004-accounts.png), [account-editor](ui-evidence/screenshots/005-account-editor.png), [catalogs](ui-evidence/screenshots/074-catalogs.png), [fiscal-year-editor](ui-evidence/screenshots/075-fiscal-year-editor.png), [catalog-executive](ui-evidence/screenshots/076-catalog-executive.png), [catalog-territory](ui-evidence/screenshots/077-catalog-territory.png), [catalog-topic](ui-evidence/screenshots/078-catalog-topic.png), [catalog-competitor](ui-evidence/screenshots/079-catalog-competitor.png), [catalog-partner](ui-evidence/screenshots/080-catalog-partner.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| CUS-01 | Customer create/read/edit/delete | Full | Shared customer records, working-account selection and linked-record deletion boundaries. |
| CUS-02 | Lifecycle/status tracking and custom status configuration | Full | Editable neutral status catalog names map explicitly to lifecycle semantics instead of inheriting organization-specific defaults. |
| CUS-03 | Account executive, territory, topic and partner catalogs | Full | Editable neutral catalogs with record links and reference validation. |
| CUS-04 | Customer aliases, email domains, website and risk flags | Full | Persisted manual fields; this does not imply automatic discovery or verified identity enrichment. |
| CUS-05 | Fiscal year, half and quarter hierarchy | Full | Complete year/half/quarter creation, period assignments and hierarchical visibility. |
| CUS-06 | Automatic rollover and activity-triggered period assignment | Full | Configured fiscal rollover coalesces skipped years, carries active accounts and assigns observed activity to current year/half/quarter while preserving history. |
| CUS-07 | Categorized/tiered competitor catalog | Full | Named/None/Unknown/Withheld per-category responses, aliases and tiers with validated catalog references. |
| CUS-08 | Competitor extraction and conservative alias matching | Full | Bounded exact name/alias extraction from saved notes/transcripts with quoted evidence and explicit ambiguity review; no fuzzy identity guessing. |
| CUS-09 | Customer CSV import, column mapping and merge behavior | Full | Header mapping, private expiring previews, explicit create/merge/skip, duplicate acknowledgement and fill-empty/replace policies with stale-revision protection. |
| CUS-10 | Customer CSV and multi-sheet workbook export | Full | Formula-safe customer CSV and real Customers/Calls/Opportunities/Next steps XLSX sheets, verified through workbook parsing. |
| CUS-11 | Automatic customer matching/discovery from meeting or mailbox evidence | Full | Native calendar inventory proves owner/external participants and exact saved domains/names; ambiguous accounts and observed business-domain draft creation require review. Native mailbox requests match current exact customer domains. |
| CUS-12 | Ambiguous account choice instead of silent duplication | Full | Explicit CRM candidate selection and conservative exact-name draft-reference creation; no fuzzy identity guessing. |

## CRM: CRM enrichment and commercial data

Independent-app source evidence: `apps/server/src/integration-workflows.ts`, `apps/server/src/native-workflows.ts`, `apps/server/src/discovery.ts`, `apps/web/src/components/CrmEnrichment.tsx`, `apps/web/src/components/NativeWorkflows.tsx`, `apps/server/src/api-routing.ts`.

UI evidence: [crm-lookup](ui-evidence/screenshots/006-crm-lookup.png), [crm-review](ui-evidence/screenshots/008-crm-review.png), [mcp-approval](ui-evidence/screenshots/007-mcp-approval.png), [api-approval](ui-evidence/screenshots/019-api-approval.png), [native-account-team-confirmation](ui-evidence/screenshots/115-native-account-team-confirmation.png), [native-account-team-history](ui-evidence/screenshots/116-native-account-team-history.png), [api-salesforce](ui-evidence/screenshots/117-api-salesforce.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| CRM-01 | Structured account lookup with explicit review/apply | Full | Observed API/MCP fields, bounded candidates and a separate shared-data application action. |
| CRM-02 | Persisted account identity pins later lookup | Full | Saved connector/account identity is reused instead of guessing from changed names. |
| CRM-03 | Observed recurring revenue with currency | Full | Numeric observed values require an observed currency; no model-estimated monetary fallback. |
| CRM-04 | Source-specific account/opportunity admission policy | Full | Native Salesforce fixed Account/Opportunity/team query grammar, saved identity pins, bounded complete-page checks and exact parent proof. Generic API/MCP operations remain separate. |
| CRM-05 | Verified linked opportunity valuation and verification snapshots | Full | Observed source opportunity identities/parents, amounts, stages and currencies form versioned account snapshots with separate currency totals; recorded local pipeline values are not silently overwritten or relabeled ARR. |
| CRM-06 | Metered milestone valuation and deduplication | Full | Reviewed structured commercial sources apply observed discounts/proration, deduplicate identical milestone IDs and reject conflicting/invalid terms instead of guessing. |
| CRM-07 | Commercial tier, sales segment and paid-seat snapshots | Full | Source-observed typed seat/tier/segment fields remain optional/unknown when absent; exact account pins, source hashes and stale application checks guard snapshots. |
| CRM-08 | Account-team self-assignment/unassignment with audited role history | Full | Native credential-owner and active-role discovery, exact self-membership proof, one-use previews, explicit write approvals, post-write native verification and private append-only role/outcome audit. Unknown effects reconcile through reads only. |
| CRM-09 | Durable enrichment result review after navigation | Full | Owner-private stored proposals and stale-account protection survive the initiating dialog. |
| CRM-10 | Saved customer account-plan issue association and call-note publishing | Full | Canonical native repository/issue verification, shared versioned customer association and own-connection publication of current linked call notes. Exact/redactable previews, source guards, unique markers and read-only uncertainty reconciliation prevent duplicate publication. |

## CALL: Calls and transcripts

Independent-app source evidence: `apps/server/src/calls.ts`, `apps/server/src/meetings.ts`, `apps/server/src/discovery.ts`, `apps/server/src/gong.ts`, `apps/server/src/gong-evidence.ts`, `apps/desktop/src/native-files.ts`, `apps/desktop/src/native-session.ts`, `apps/web/src/components/NativeCallFiles.tsx`, `apps/web/src/components/GongWorkspace.tsx`, `apps/web/src/components/CallInventory.tsx`, `apps/web/src/components/CallWorkspace.tsx`, `apps/web/src/components/RecordEditor.tsx`.

UI evidence: [engagements](ui-evidence/screenshots/011-engagements.png), [call-editor](ui-evidence/screenshots/012-call-editor.png), [call-workspace](ui-evidence/screenshots/013-call-workspace.png), [transcripts](ui-evidence/screenshots/014-transcripts.png), [native-gong-policy](ui-evidence/screenshots/142-native-gong-policy.png), [native-gong-recovery](ui-evidence/screenshots/144-native-gong-recovery.png), [native-gong-import](ui-evidence/screenshots/145-native-gong-import.png), [native-call-relink](ui-evidence/screenshots/166-native-call-relink.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| CALL-01 | Customer-linked call records and metadata | Full | Date, duration, type, topic, notes, attendees/meeting fields and safe customer bindings. |
| CALL-02 | Distinct preparation and call-note document links | Full | Both document bindings are preserved independently. |
| CALL-03 | Manual/file transcript attachment and duplicate-content protection | Full | Bound transcripts and content-hash deduplication. |
| CALL-04 | Native editor launch and native attachment relinking | Full | The real sandboxed native client selects bounded UTF-8 attachments, rechecks actual user/workspace/session and original call/customer versions, explicitly shares exact content through HTTP, and relinks moved files only to the same saved hash. Current linked notes/preparation open through non-overwriting local mirrors and fixed system/VS Code/Obsidian actions. Original transcript provenance is never rewritten; source changes and partial local/server outcomes remain explicit. |
| CALL-05 | Calendar-first meeting inventory and reviewed import | Full | Durable owner-scoped native calendar inventory, observed participants/meeting identity, explicit customer choice and real reviewed call creation. |
| CALL-06 | Targeted transcript recovery for one selected meeting | Full | Native Gong user/workspace, non-private recording, actual attendee/speaker, exact CRM/commercial customer and saved meeting/date proof gate complete exact-call transcript acquisition. Pending review/direct explicit import, fresh native privacy checks, credential/source generations and atomic commit prevent ambiguous or stale attachment. |
| CALL-07 | Unattended post-meeting transcript scout | Full | Separately opted-in durable native Gong scouting admits only owned dated missing-transcript calls under positive customer/commercial/attendance/meeting proof. Fair retry rotation, previous-version filtering before limits, complete-page/transcript budgets, separate automatic shared-import consent and explicit partial/cancellation outcomes form a real unattended collector. |
| CALL-08 | Automatic customer/domain/topic matching for calls | Full | Observed external participants, exact saved domain/name/alias matches and configured topic terms populate reviewed inventory without inferred company identities. |
| CALL-09 | Same-customer/day duplicate-call policy | Full | Stable meeting-source deduplication and same-customer/day guards require explicit separate-call acknowledgement. |
| CALL-10 | Safe call reassignment and dependent-record scope | Full | Transcript/demo relationships prevent inconsistent reassignment; composite demo links enforce the same customer. |
| CALL-11 | Background call-processing progress across navigation | Full | Meeting inventory, native recovery/scouting and generation use owner-private durable jobs, cancellation/lease checks and restored progress across navigation. Independent native source policies retain their real scope and permissions. |

## DAY: Daily priorities, wrap-up and return briefs

Independent-app source evidence: `apps/server/src/daily.ts`, `apps/server/src/gong.ts`, `apps/server/src/commercial-history.ts`, `apps/server/src/return-sources.ts`, `apps/server/src/source-admission.ts`, `apps/web/src/components/CommercialHistory.tsx`, `apps/web/src/components/ReturnSourceControls.tsx`, `apps/server/src/reminders.ts`, `apps/server/src/mailboxes.ts`, `apps/server/src/chats.ts`, `apps/server/src/private-triage.ts`, `apps/server/src/github-work.ts`, `apps/web/src/components/GitHubWork.tsx`, `apps/web/src/components/DailyBriefs.tsx`.

UI evidence: [daily-priorities](ui-evidence/screenshots/106-daily-priorities.png), [daily-scheduling](ui-evidence/screenshots/107-daily-scheduling.png), [reminders](ui-evidence/screenshots/054-reminders.png), [schedules](ui-evidence/screenshots/056-schedules.png), [native-github-queue](ui-evidence/screenshots/122-native-github-queue.png), [native-github-policy](ui-evidence/screenshots/123-native-github-policy.png), [private-native-triage](ui-evidence/screenshots/141-private-native-triage.png), [native-account-baseline-policy](ui-evidence/screenshots/151-native-account-baseline-policy.png), [native-account-changes](ui-evidence/screenshots/152-native-account-changes.png), [native-daily-wrapup](ui-evidence/screenshots/153-native-daily-wrapup.png), [wrapup-backfill](ui-evidence/screenshots/154-wrapup-backfill.png), [live-return-source-plan](ui-evidence/screenshots/155-live-return-source-plan.png), [live-return-source-outcomes](ui-evidence/screenshots/156-live-return-source-outcomes.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| DAY-01 | Deterministic morning call-preparation/follow-up priorities | Full | Dedicated deterministic scoring of recorded upcoming unprepared calls, overdue/undrafted follow-ups and unsnoozed private reminders. |
| DAY-02 | Explanations, user overrides and historical morning snapshots | Full | Owner-private saved daily runs, per-item reasons, explicit score overrides and historical export preserve the reviewed snapshot. |
| DAY-03 | Issue/PR responsibility scoring with snooze/ignore | Full | Owner-private fixed repository reads prove native actor/assignee/author/reviewer and exact head-SHA CI metadata. Deterministic scores, durable ignore/snooze, bounded fair native rechecks, explicit partial coverage and deduplicated daily priorities form a real source-specific queue. |
| DAY-04 | End-of-day meeting wrap-up and missing-note backfill | Full | Metadata-only native recording reads prove exact trusted self/customer attendance, past non-private meeting/date/CRM/commercial scope and review-timezone instants under shared source budgets. Native-confirmed meetings stay distinct from human-recorded completion; invitees remain unknown. Human backfill atomically creates/links notes or updates only a current pristine scaffold, preserving original reviewed/external content. |
| DAY-05 | Weekday, leave and missed-run recovery rules for daily workflows | Full | Timezone/due-hour admission skips weekends, explicit leave, cached native day-off events and saved kind/day runs; missed intervals coalesce. |
| DAY-06 | Return-from-leave brief with release/follow-up/source sections | Full | Explicit native Slack/Teams/mailbox/issue and public release plans perform real bounded acquisition before the private return snapshot. Durable parent/batch/child identities, native authorization generations, queue draining, cancellation/reconciliation and replay gates preserve authority. Successful selected-source triage/feed windows, current follow-ups and explicit partial diagnostics never substitute failed/unselected old cache or certify complete upstream history. |
| DAY-07 | Baseline/window account-change review and ranked numeric highlights | Full | Native Salesforce self/account/opportunity parent/amount/stage/currency reads create owner-private actual-time baseline history and later live endpoint comparisons. Comparable account/currency numeric deltas are ranked without FX, absent-currency zero fill, shared CRM overwrite or ARR relabeling. Earlier unavailable/intervening/warehouse history is explicitly unknown; current observations are never backdated into a requested window. |
| DAY-08 | Private-message triage with copy-safe bounded summaries | Full | Opt-in native Slack/Teams and mailbox sources prove original sender/self and privacy context. Exact local-date windows merge up to 100 candidates into 15 owner-private sender/text groups with 1,000-character Unicode-safe excerpts, copy/repeat counts and current native authorization checks. Live plans restrict triage to successful selected sources; no failed/unselected cache substitution or general/customer-context crossover. |

## FUP: Customer follow-ups

Independent-app source evidence: `apps/server/src/calls.ts`, `apps/server/src/writing.ts`, `apps/server/src/generation.ts`, `apps/server/src/incidents.ts`, `apps/server/src/gong.ts`, `apps/web/src/components/GenerationSources.tsx`, `apps/web/src/components/IncidentPolicies.tsx`, `apps/server/src/mailboxes.ts`, `apps/server/src/mailbox-drafts.ts`, `apps/server/src/chats.ts`, `apps/web/src/components/NativeChats.tsx`, `apps/server/src/note-ingestion.ts`, `apps/web/src/components/NoteIngestion.tsx`, `apps/web/src/components/TranscriptOutputs.tsx`, `apps/web/src/components/MailboxDraftControls.tsx`, `apps/server/src/memory.ts`.

UI evidence: [follow-ups](ui-evidence/screenshots/022-follow-ups.png), [follow-up-evidence](ui-evidence/screenshots/023-follow-up-evidence.png), [follow-up-review](ui-evidence/screenshots/024-follow-up-review.png), [native-inbox-review](ui-evidence/screenshots/118-native-inbox-review.png), [native-mailbox-policy](ui-evidence/screenshots/119-native-mailbox-policy.png), [native-mailbox-draft-confirmation](ui-evidence/screenshots/120-native-mailbox-draft-confirmation.png), [native-mailbox-draft-history](ui-evidence/screenshots/121-native-mailbox-draft-history.png), [note-ingestion](ui-evidence/screenshots/132-note-ingestion.png), [note-template](ui-evidence/screenshots/133-note-template.png), [native-chat-sources](ui-evidence/screenshots/136-native-chat-sources.png), [native-chat-private-policy](ui-evidence/screenshots/137-native-chat-private-policy.png), [native-chat-private-share](ui-evidence/screenshots/138-native-chat-private-share.png), [native-gong-context](ui-evidence/screenshots/146-native-gong-context.png), [generation-source-plan](ui-evidence/screenshots/147-generation-source-plan.png), [generation-source-coverage](ui-evidence/screenshots/148-generation-source-coverage.png), [public-incident-policy](ui-evidence/screenshots/143-public-incident-policy.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| FUP-01 | Grounded follow-up extraction from call evidence | Full | Exact current-transcript quotations are required before storing generated items. |
| FUP-02 | Pending/sent/replied lifecycle | Full | Manual state records actions; it does not send communications. |
| FUP-03 | Email/chat channel classification and editable content | Full | Email and chat channel fields plus explicit content review. |
| FUP-04 | Task checklists with completion tracking | Full | Persisted checklist items and manual completion. |
| FUP-05 | Full-text follow-up search combined with status | Full | Combined status and case-insensitive title/body/source/checklist search. |
| FUP-06 | Iterative model refinement of the current answer | Full | Owner-private refinement includes the original request/current edited answer and scoped memory, then requires explicit source/version-bound application. |
| FUP-07 | Analyze sent examples and approve learned writing style | Full | Three-to-twenty owner-reviewed sent/replied examples produce a private generic preference proposal; source identifiers are rejected and approval/suppression/exclusions govern application. |
| FUP-08 | Combined saved and external context for drafting | Full | Explicit per-run shared-context selection gathers reviewed customer-bound preparation profiles, qualified native recordings and native public incidents before tool-free drafting. Saved facts, memory, historical evidence and coverage stay separate; exact generic approvals, original credentials/source incarnations, current facts, explicit partial diagnostics and stale application guards remain enforced. |
| FUP-09 | Automatic service-incident correlation | Full | Fixed unauthenticated native Statuspage component/recent/unresolved reads verify page identity, exact service terms/components and observed time overlap. Bounded public incident candidates enrich selected drafts without asserting customer impact, cause or complete history; no private/admin credential, provider default or MCP retry is used. |
| FUP-10 | Dedicated remote call-intelligence enrichment | Full | Dedicated native Gong metadata/transcript acquisition proves trusted self, exact workspace, non-private recording, pinned observed commercial CRM Account and actual customer/self attendance. Complete bounded historical account recordings remain separate from selected meeting transcripts and are consumed by dedicated generators only under explicit source consent and fresh sharing checks. |
| FUP-11 | Create a reviewed mailbox draft without sending | Full | Native Gmail/Outlook owner OAuth, current customer-domain recipients, reviewed body/source versions, one-use exact confirmations and native unsent-draft proof. Unique markers and read-only reconciliation handle uncertainty; no send operation exists. |
| FUP-12 | Automatic actionable-inbox discovery | Full | Explicit native self-inbox read grants and bounded automatic schedules, original sender/self-recipient/customer-domain admission, MIME/copy/automation guards, source dedup and reviewed follow-up import without fabricated calls. |
| FUP-13 | Automatic chat-request follow-up discovery | Full | Dedicated scheduled Slack human-user and Teams read-only OAuth collectors verify original sender/self-recipient, conversation/member/privacy evidence and exact customer domains. Rich quote/forward/bot guards, durable source receipts, source-incarnation checks and extra private-to-shared consent precede reviewed Pending follow-ups; no fictional calls or sends. |
| FUP-14 | Automatic note-folder action-item scanning | Full | Persisted bounded vault ingestion scans changed projected notes with exactly one completed same-customer call. Exact quotes, captured versions/hashes, per-workflow receipts, partial diagnostics and cancellation guards produce Pending drafts without invented transcripts or sends. |
| FUP-15 | Automatic reply detection | Full | Separately opt-in native detection requires an owner-reviewed manually Sent follow-up, later same-thread original customer sender and self recipient. Processed, forwarded and automated messages cannot change status. |
| FUP-16 | Configurable generated call-note scaffold | Full | Owner-private validated Markdown template editor, safe literal placeholders and atomic rendered document/call attachment feed real external-edit synchronization and periodic ingestion. Untouched scaffolds cannot become customer request evidence. |

## FDB: Product feedback

Independent-app source evidence: `apps/server/src/calls.ts`, `apps/server/src/native-workflows.ts`, `apps/server/src/note-ingestion.ts`, `apps/server/src/github-work.ts`, `apps/web/src/components/TranscriptOutputs.tsx`, `apps/web/src/components/NativeWorkflows.tsx`, `apps/web/src/components/GitHubWork.tsx`.

UI evidence: [feedback](ui-evidence/screenshots/025-feedback.png), [note-ingestion](ui-evidence/screenshots/132-note-ingestion.png), [feedback-release-check](ui-evidence/screenshots/124-feedback-release-check.png), [feedback-resolution-review](ui-evidence/screenshots/125-feedback-resolution-review.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| FDB-01 | Extract classified feedback with current source quotes | Full | Feature requests, pain points and bugs remain bound to the transcript/customer. |
| FDB-02 | Manual draft/review/link/resolution lifecycle | Full | Explicit state controls and source identity are visible. |
| FDB-03 | Saved issue-link editing and navigation | Full | Versioned dedicated issue-URL editor and safe navigation, separate from external issue creation. |
| FDB-04 | Type-aware issue find/create actions | Full | Native repository-bound literal search, observed organization issue types, explicit source-bound result linking and redacted classified issue previews/creation. Exact-title duplicates and uncertain writes are guarded. |
| FDB-05 | Automatic source-note feedback scan | Full | The periodic note scanner independently receipts feedback extraction per document/content hash, requires exact saved-note quotes and current customer/call bindings, and keeps outputs Draft. Failed sources remain retryable and visible. |
| FDB-06 | Release matching and resolution checks | Full | Scheduled native repository checks verify linked issue state and exact issue-URL references in published native release notes. Owner-private checks require fresh native closed-state proof and explicit versioned review before shared resolution; closure/reference is never relabeled shipment. |
| FDB-07 | Tentative cross-customer trend grouping | Full | Normalized exact title/type groups require at least two distinct saved customers and remain explicitly tentative review hypotheses. |
| FDB-08 | Reject unsupported quotations instead of empty success | Full | Invalid evidence fails and does not become a completed extraction ledger entry. |

## REL: Release intelligence

Independent-app source evidence: `apps/server/src/releases.ts`, `apps/server/src/discovery.ts`, `apps/web/src/components/Releases.tsx`, `apps/web/src/components/SourceDiscovery.tsx`.

UI evidence: [release-radar](ui-evidence/screenshots/052-release-radar.png), [release-feed-editor](ui-evidence/screenshots/053-release-feed-editor.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| REL-01 | Release source refresh and deduplicated cache | Full | Explicit JSON Feed/RSS/Atom sources with stable source identities. |
| REL-02 | Search, stage classification and sortable/filterable table | Full | Source-excerpt table with text search, stage/favorite filters and title/stage/date sorting. |
| REL-03 | Persistent favorites | Full | Favorite/unfavorite and favorites-only view. |
| REL-04 | Batched cached model-generated value summaries | Full | Source-quoted value drafts for selected releases with all-or-nothing evidence/version checks and source-change invalidation. |
| REL-05 | Metadata-derived ship confidence | Full | Recorded planned-date moves lower confidence; missing commitment evidence stays explicitly unknown. |
| REL-06 | Contact/owner metadata editing | Full | Versioned owner/contact/date/notes editor with explicit observed-not-committed wording. |
| REL-07 | Verified public contact-channel discovery | Full | Release-bound public/original source proof rejects private/direct/copy markers, ranks release-term matches and requires reviewed application. |
| REL-08 | Service ownership/dependency catalog discovery | Full | Release-bound observed owner/dependency evidence, exact source target/version checks and review/apply without invented metadata. |
| REL-09 | Automatic/bulk discovery queues and partial-source results | Full | Coalesced private per-profile one-shot queues report unconfigured releases and individual admission/source failures; every external tool read still requires exact approval. |
| REL-10 | Explicit clear/suppression of future discovery | Full | Stable feed-identity suppression survives ordinary cache reset and requires explicit re-enable. |
| REL-11 | Periodic feed refresh and cache-clear controls | Full | Model-free native refresh schedules and explicit cache clear preserve separate metadata-discovery authority. |

## CAL: Work week and calendar actions

Independent-app source evidence: `apps/server/src/calendars.ts`, `apps/server/src/native-oauth.ts`, `apps/server/src/calendar-responses.ts`, `apps/server/src/calendar-analysis.ts`, `apps/server/src/alternate-calendars.ts`, `apps/web/src/components/WorkWeek.tsx`, `apps/web/src/components/WeekGrid.tsx`.

UI evidence: [work-week](ui-evidence/screenshots/058-work-week.png), [calendar-connection](ui-evidence/screenshots/059-calendar-connection.png), [calendar-block-editor](ui-evidence/screenshots/060-calendar-block-editor.png), [calendar-confirmation](ui-evidence/screenshots/061-calendar-confirmation.png), [calendar-reconciliation](ui-evidence/screenshots/062-calendar-reconciliation.png), [calendar-analysis](ui-evidence/screenshots/127-calendar-analysis.png), [calendar-alternate](ui-evidence/screenshots/126-calendar-alternate.png), [native-invitation-confirmation](ui-evidence/screenshots/128-native-invitation-confirmation.png), [native-invitation-history](ui-evidence/screenshots/129-native-invitation-history.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| CAL-01 | Authenticated calendar event retrieval | Full | Per-user native calendar OAuth and bounded structured API reads. |
| CAL-02 | Week/date and IANA timezone selection | Full | Timezone-aware server queries and deterministic local date formatting. |
| CAL-03 | Cached week and event availability | Full | Private persisted events and explicit cached loading. |
| CAL-04 | Focus-gap suggestions | Full | Bounded deterministic weekday gaps; suggestions are not writes. |
| CAL-05 | Self-only block preview, conflict check and confirmation | Full | Persisted single-use preview, fresh conflicts, no invited third parties. |
| CAL-06 | Dispatch idempotency and uncertain-outcome reconciliation | Full | No automatic ambiguous-write retry; provider-verified manual reconciliation. |
| CAL-07 | Dedicated calendar-source fallback | Full | Explicit reviewed read-only alternate API/MCP week profiles require observed authenticated-user participation, exact call approval and scope generations. This is separate selection, never an automatic retry after API/native failure or write/RSVP authority. |
| CAL-08 | Interactive week grid and overlap lanes | Full | Seven-day native-event grid, deterministic overlapping lanes, keyboard editing and drag placement with DST ambiguity rejection. |
| CAL-09 | Local event corrections, drag/drop and deletion | Full | Private version/source-hash-bound title/time/busy/day-off and hide/restore corrections; provider calendars and fresh remote conflict checks are never rewritten. |
| CAL-10 | Out-of-office/day-off classification | Full | Observed all-day out-of-office markers and preserved local dates suppress workday/focus suggestions without inventing attendance. |
| CAL-11 | Automatic next-week analysis and completion acknowledgement | Full | Native-only availability analysis clips/merges busy intervals, records scoped conflicts/gaps, persists per-target-week scheduled admission and explicit versioned acknowledgement, and rejects stale source/authorization generations. |
| CAL-12 | Strict week-scope asynchronous reconciliation | Full | Client scope generations, server sync generations and authorization epochs reject stale week/identity results; stable event upserts preserve local corrections. |
| CAL-13 | Invitation response actions with confirmation | Full | Native owner/self-attendee/organizer proof, one-use accept/tentative/decline previews, preserved guest responses, source/auth guards, native post-read proof and non-replayable uncertainty history are distinct from focus blocks. |

## VLT: Note Vault and call preparation

Independent-app source evidence: `apps/server/src/vault.ts`, `apps/server/src/calls.ts`, `apps/server/src/generation.ts`, `apps/server/src/preparation.ts`, `apps/desktop/src/native-files.ts`, `apps/desktop/src/native-session.ts`, `apps/desktop/src/preload.ts`, `apps/web/src/components/NativeVault.tsx`, `apps/web/src/components/GenerationSources.tsx`, `apps/web/src/components/ProactivePreparation.tsx`, `apps/web/src/components/NoteVault.tsx`.

UI evidence: [vault](ui-evidence/screenshots/028-vault.png), [vault-editor](ui-evidence/screenshots/029-vault-editor.png), [call-workspace](ui-evidence/screenshots/013-call-workspace.png), [generation-source-plan](ui-evidence/screenshots/147-generation-source-plan.png), [generation-source-coverage](ui-evidence/screenshots/148-generation-source-coverage.png), [proactive-prep-policy](ui-evidence/screenshots/149-proactive-prep-policy.png), [proactive-prep-outcomes](ui-evidence/screenshots/150-proactive-prep-outcomes.png), [native-local-vault](ui-evidence/screenshots/164-native-local-vault.png), [native-editor-mirror](ui-evidence/screenshots/165-native-editor-mirror.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| VLT-01 | Markdown knowledge storage, preview, edit and export | Full | Authorized server folder with typed saved document versions. |
| VLT-02 | Arbitrary local vault selection | Full | An actual native folder picker grants an ephemeral opaque local mirror/inventory permission for the configured origin and real authenticated owner/workspace/session. Metadata-only bounded discovery, exact text inspection, explicit shared/customer import consent and versioned server saves preserve the thin-client boundary. Local paths never become server filesystem roots; linked/replaced roots, hidden traversal and byte/character/entry limits are enforced without truncation. |
| VLT-03 | Explicit external-edit synchronization and conflict protection | Full | Saved content is preserved and conflicting files are not silently replaced. |
| VLT-04 | Automatic watcher/background scanning | Full | Persistent model-free authorized-server-folder scan schedules continue independently of the client with source/cancellation checks. |
| VLT-05 | Processed-note archive workflow | Full | Versioned logical processed archive/restore preserves file paths, document identity and independent call-note/preparation links. |
| VLT-06 | Filename-based note discovery and automatic call attachment | Full | Exact call-ID or customer-ID/date Markdown filenames attach only one unambiguous same-customer call; conflicts/existing different links require review. |
| VLT-07 | System/default/specialized note-editor launching | Full | Real native system/default, VS Code and Obsidian open-file actions operate only on selected/current local handles. Server documents are version/hash-checked and mirrored exclusively; local differences fail or require a distinct keep-both copy. Fixed encoded file-only URI formats accept no renderer commands, content or callbacks; unsupported handlers/formats and post-export scope changes fail explicitly. Synthetic native tests do not certify an installed external editor. |
| VLT-08 | Generate a call-preparation briefing from saved customer/call evidence | Full | Saved account/CRM context, call history and selected transcript feed a tool-free briefing. |
| VLT-09 | Separate linked preparation document | Full | Generated Markdown is projected and attached separately from call notes. |
| VLT-10 | Automatic external-source preparation enrichment | Full | The actual preparation generator acquires separately authorized customer-bound profiles, complete qualified historical recordings and native public incident context, then saves a real source-labeled briefing. Exact API/MCP approvals, no failover, current facts/source credentials, native privacy refresh and atomic document/call attachment guard publication. |
| VLT-11 | Proactive calendar-driven preparation | Full | Opt-in native calendar/customer/model policies prove fresh owner/meeting/time/domain scope for existing reviewed upcoming calls. Lead-window/batch bounds, before-limit deduplication, one immutable task claim per durable admission and fresh native/policy/record checks produce projected linked briefings without new calls/customers, duplicate work or overwriting existing prep; policy changes cancel old children. |
| VLT-12 | Standalone document deletion/attachment management UI | Full | Versioned document delete with retained/tombstoned file, processed archive/restore and independent notes/prep attach/relink/detach controls. |

## REF: Private reflections

Independent-app source evidence: `apps/server/src/career.ts`, `apps/server/src/career-files.ts`, `apps/server/src/career-evidence.ts`, `apps/web/src/components/Career.tsx`, `apps/web/src/components/CareerEvidence.tsx`.

UI evidence: [career-reflections](ui-evidence/screenshots/036-career-reflections.png), [career-period](ui-evidence/screenshots/037-career-period.png), [career-question](ui-evidence/screenshots/038-career-question.png), [career-evidence](ui-evidence/screenshots/040-career-evidence.png), [career-evidence-editor](ui-evidence/screenshots/041-career-evidence-editor.png), [career-review](ui-evidence/screenshots/039-career-review.png), [native-career-evidence](ui-evidence/screenshots/130-native-career-evidence.png), [career-source-provenance](ui-evidence/screenshots/131-career-source-provenance.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| REF-01 | Saved review periods and reflection questions | Full | Private versioned records and a focused selected-question workspace. |
| REF-02 | Manual saved answers | Full | Explicit save with original period/question and evidence bindings. |
| REF-03 | Automatic answer saving, word counts and question navigation | Full | Debounced autosave flushes to the original period/question, preserves failed drafts, shows word count and supports previous/next navigation with explicit retry/reload. |
| REF-04 | Explicit evidence selection and private source library | Full | Manual private evidence can be selected and kept out of customer workflows. |
| REF-05 | Dedicated external evidence gathering and automatic ledger-document refresh | Full | Explicit private-purpose dated native calendar/mailbox and approved-profile gathering creates owner-private review batches. Versioned replace/recapture, server provenance, source limitations and automatically mirrored evidence-ledger Markdown preserve manual changes and privacy. |
| REF-06 | Tool-free generated proposal with explicit apply/discard | Full | Generated text remains a private proposal until reviewed. |
| REF-07 | Refinement with original answer and stale-result guards | Full | Refinement binds original question/answer, edited current proposal and selected evidence versions; reviewed or changed sources cannot be overwritten. |
| REF-08 | Work/career privacy separation | Full | Owner-scoped records and purpose-separated memory; general research excludes private career data. |
| REF-09 | Saved-answer-only reflection export | Full | Committed-answer-only Markdown export excludes evidence, proposals, goals and impact; full private notebook export is a separate action. |

## IMP: Impact ledger, goals and weekly output

Independent-app source evidence: `apps/server/src/career.ts`, `apps/server/src/career-files.ts`, `apps/server/src/career-catchup.ts`, `apps/server/src/career-evidence.ts`, `apps/web/src/components/Career.tsx`, `apps/web/src/components/CareerFiles.tsx`, `apps/web/src/components/WeeklyCatchUp.tsx`.

UI evidence: [career-impact](ui-evidence/screenshots/042-career-impact.png), [career-impact-editor](ui-evidence/screenshots/043-career-impact-editor.png), [career-goals](ui-evidence/screenshots/044-career-goals.png), [career-goal-editor](ui-evidence/screenshots/045-career-goal-editor.png), [career-contribution](ui-evidence/screenshots/046-career-contribution.png), [career-weekly](ui-evidence/screenshots/047-career-weekly.png), [career-files](ui-evidence/screenshots/108-career-files.png), [career-catch-up](ui-evidence/screenshots/109-career-catch-up.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| IMP-01 | Deduplicated impact capture and deletion tombstones | Full | Recorded-work capture does not repeatedly recreate deliberately removed sources. |
| IMP-02 | Selection from calls, feedback, events and completed follow-ups | Full | Owner-attributed completed calls/tasks, past events, reviewed feedback and sent/replied follow-ups feed deduplicated private impact capture. |
| IMP-03 | Editable impact entries and evidence links | Full | Manual record editing and explicit evidence labels/URLs. |
| IMP-04 | Promotion goals and explicit progress contributions | Full | Target dates, manual overrides and linked/manual evidence contributions. |
| IMP-05 | Source-detachment and detailed attribution audit | Full | Original work-source deletion is reconciled before private context/weekly use. Saved manual impact text and goal points remain, detached associations are labelled/audited once, and detached sources cannot drive automatic weekly/catch-up claims. |
| IMP-06 | Mirrored Markdown ledger and external-write history recovery | Full | Owner-private committed-record Markdown, immutable record/external history, source/disk version checks, displaced-write journals and explicit full-version recovery preserve both intents without changing Career facts. |
| IMP-07 | Five-to-eight cited completed-week impact bullets | Full | Private evidence IDs and completed Monday-Sunday UTC week are validated. |
| IMP-08 | Week-timezone options and external weekly evidence | Full | IANA completed-week validation and selected reviewed dated native/calendar/mailbox or approved-profile sources feed weekly drafting with current source versions. Invitations/requests do not prove impact; insufficient evidence explicitly fails instead of inventing bullets. |
| IMP-09 | Automatic weekly catch-up, retries and vault artifacts | Full | Private persistent coalesced queues batch eight completed evidence-backed weeks, cap admitted attempts at three, expose explicit retry/remaining work and project source-cited drafts to owner-private weekly Markdown. |

## RFI: Questionnaires and evidence-backed answers

Independent-app source evidence: `apps/server/src/rfi.ts`, `apps/server/src/document-parser.ts`, `apps/web/src/components/RfiWorkspace.tsx`.

UI evidence: [rfi](ui-evidence/screenshots/030-rfi.png), [rfi-workspace-editor](ui-evidence/screenshots/031-rfi-workspace-editor.png), [rfi-question-editor](ui-evidence/screenshots/032-rfi-question-editor.png), [rfi-evidence-editor](ui-evidence/screenshots/033-rfi-evidence-editor.png), [rfi-import](ui-evidence/screenshots/034-rfi-import.png), [rfi-review](ui-evidence/screenshots/035-rfi-review.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| RFI-01 | Customer/shared RFI workspaces and questions | Full | Versioned documents/questions with explicit customer or shared scope. |
| RFI-02 | Questionnaire and evidence file parsing | Full | CSV/XLSX/text/Markdown/PDF/DOCX with explicit limits and isolated parsing. |
| RFI-03 | Explicit evidence selection and cited proposal generation | Full | Bound source passages and exact quotations are required. |
| RFI-04 | Human review/apply and stale-answer protection | Full | Unaccepted proposals do not overwrite newer saved answers. |
| RFI-05 | Scope reassignment and source/question management | Full | Versioned per-source/question deletion and explicit scope-approved reassignment invalidate proposals/answers and recreate identities so old customer evidence is not silently relabeled. |
| RFI-06 | Historical reviewed-answer memory reuse during generation | Full | Purpose/customer-scoped reviewed-answer recall is secondary context; affirmative output still requires quotations from current explicitly selected evidence. |
| RFI-07 | Formula-safe CSV and Markdown export | Full | Reviewed document export and protected spreadsheet output. |
| RFI-08 | Customer deletion preserves source scope | Full | Customer-linked questionnaire data is deleted rather than silently made global. |

## MEM: Persistent memory

Independent-app source evidence: `apps/server/src/memory.ts`, `apps/server/src/writing.ts`, `apps/server/src/portability.ts`, `apps/web/src/components/Memory.tsx`, `apps/web/src/components/PortableTools.tsx`, `apps/web/src/components/AiCustomization.tsx`.

UI evidence: [memory-work](ui-evidence/screenshots/048-memory-work.png), [memory-career](ui-evidence/screenshots/051-memory-career.png), [memory-editor](ui-evidence/screenshots/049-memory-editor.png), [memory-forget](ui-evidence/screenshots/050-memory-forget.png), [ai-customization](ui-evidence/screenshots/081-ai-customization.png), [legacy-memory-review](ui-evidence/screenshots/135-legacy-memory-review.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| MEM-01 | Persistent purpose/customer-separated memory | Full | Owner/private work and career scopes with explicit customer binding. |
| MEM-02 | Committed-source capture breadth | Full | Committed account/call/task/opportunity/follow-up/feedback/RFI/Career facts plus past scoped events and user-authored completed-work conversation context are captured; unreviewed model assertions are excluded. |
| MEM-03 | Retention, expiry and pinning | Full | Purpose and per-source retention/caps, exact unpinned eviction, pins and source/suppression-aware expiry reconciliation. |
| MEM-04 | Explicit fact/preference management | Full | Manual add/edit, purpose selection, search and pin controls. |
| MEM-05 | Source suppression after forgetting | Full | Forgetting is distinct from deleting the source and prevents ordinary recapture. |
| MEM-06 | Source update/delete reconciliation | Full | Scoped source identities, committed update times and deletion cleanup. |
| MEM-07 | Customer-aware bounded recall | Full | Customer data does not become unrestricted global drafting context. |
| MEM-08 | Learned writing preferences and inherited exclusions | Full | Reviewed generic style proposals become pinned work preferences only after approval; per-customer inherited exclusions and deliberate forgetting take precedence over recapture. |
| MEM-09 | Automatic career intent recognition in general Chat | Full | Clear personal Career intent selects a separate owner-private tool-free conversation purpose without customer, shared-playbook or work-memory crossover. |
| MEM-10 | Legacy profile/history memory administration | Full | Neutral owned profile/history JSON enters a private expiring quarantine. Per-item Career/explicit Work-customer review, immutable receipts, dedup/forgetting/explicit recapture, scoped export and preview deletion prevent silent purpose or customer relabeling. |
| MEM-11 | Automatic memory injection across drafting workflows | Full | Automatic bounded purpose/customer recall is wired into call prep, follow-up/feedback extraction/refinement, RFI and private reflection/weekly generation without substituting history for required current evidence. |

## CHAT: Research chat and model controls

Independent-app source evidence: `apps/server/src/harness.ts`, `apps/server/src/source-planning.ts`, `apps/server/src/model-capabilities.ts`, `apps/server/src/research.ts`, `apps/server/src/providers.ts`, `apps/server/src/app-help.ts`, `apps/server/src/portability.ts`, `packages/contracts/src/playbooks.ts`, `packages/contracts/src/intent.ts`, `apps/web/src/components/Assistant.tsx`, `apps/web/src/components/ModelControls.tsx`.

UI evidence: [chat](ui-evidence/screenshots/066-chat.png), [app-help](ui-evidence/screenshots/114-app-help.png), [server-tasks](ui-evidence/screenshots/069-server-tasks.png), [providers](ui-evidence/screenshots/085-providers.png), [provider-openai](ui-evidence/screenshots/086-provider-openai.png), [provider-anthropic](ui-evidence/screenshots/087-provider-anthropic.png), [provider-gemini](ui-evidence/screenshots/088-provider-gemini.png), [provider-compatible](ui-evidence/screenshots/089-provider-compatible.png), [model-list](ui-evidence/screenshots/090-model-list.png), [portable-skills](ui-evidence/screenshots/134-portable-skills.png), [chat-source-default](ui-evidence/screenshots/157-chat-source-default.png), [chat-source-plan](ui-evidence/screenshots/158-chat-source-plan.png), [model-capability-unknown](ui-evidence/screenshots/159-model-capability-unknown.png), [model-capability-consent](ui-evidence/screenshots/160-model-capability-consent.png), [model-capability-observed](ui-evidence/screenshots/161-model-capability-observed.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| CHAT-01 | Account/shared-workspace research conversation | Full | Private durable threads and selected work context. |
| CHAT-02 | Relevant-source planning across configured integrations | Full | Default bounded semantic planning uses actual saved reviewed capabilities before any integration connection. Owner-private durable selected/excluded plans, source/provider incarnations, exact credential/API-route guards, a shared model-step budget, private Career suppression and exact later call approvals preserve scope. Invalid plans stop without lexical/all-source fallback; explicit/all/context-only modes remain available. |
| CHAT-03 | Links to dedicated feature workspaces | Full | Real app destinations preserve customer scope. |
| CHAT-04 | Product-help knowledge and exact settings/bug-report cards | Full | Committed independent-app docs, exact Settings destinations and source-safe structured support cards replace private source-code help routes. |
| CHAT-05 | Generic safe database schema/relationship inspection | Full | Bounded allowlisted physical business columns/relationships with safe pagination; no raw SQL, authentication tables, row data or environment access. |
| CHAT-06 | Strict read-only general research mode | Full | The client defaults to read-only general research; writing transports are rejected before approval even when an MCP operation resolves to API. Legacy explicit API clients preserve their prior authority unless readOnly is requested. |
| CHAT-07 | Separate automatically selected career chat purpose | Full | Career intent creates a distinct immutable private-purpose thread; existing work threads are not silently converted or captured into Career context. |
| CHAT-08 | Model and reasoning selection in the composer | Full | Live native model metadata and separately consented fixed synthetic positive/invalid-value probes distinguish declared/observed controls from unknown support. Native reasoning telemetry plus parameter-specific rejection, independently expiring owner/model/endpoint/configuration/key/incarnation bindings, real cancellation and per-turn validation prevent HTTP-success/name-based inference. Native/adaptive effort and manual budgets remain distinct; visibly unverified expert/legacy choices and saved defaults are preserved. |
| CHAT-09 | Restored conversation history and bounded replay | Full | Server-owned threads, owner scope and bounded recent context replace browser-local retention. |
| CHAT-10 | Markdown, links and saved draft output | Full | Inert Markdown/GFM rendering and real feature links. |
| CHAT-11 | Per-message copy controls | Full | Accessible per-message copy controls with explicit clipboard failure reporting. |
| CHAT-12 | Progress, cancellation and configurable run budgets | Full | Durable tasks, exact approvals, explicit time/step/tool limits and cancellation. |
| CHAT-13 | Portable workflow-skill bundles | Full | Real MIT Agent Skills ZIP directories and neutral manifests derive from the same independent runtime playbook catalog. Private additions need explicit export opt-in; owned JSON imports require per-item/versioned preference review and cannot import permissions, providers or budgets. |

## EVT: Events and analytics

Independent-app source evidence: `apps/server/src/events.ts`, `apps/web/src/components/EventsAnalytics.tsx`.

UI evidence: [events](ui-evidence/screenshots/063-events.png), [event-editor](ui-evidence/screenshots/064-event-editor.png), [analytics](ui-evidence/screenshots/065-analytics.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| EVT-01 | Field event/site-visit CRUD and customer associations | Full | Typed event categories, dates, attendees, notes and outcomes. |
| EVT-02 | Impact/sentiment dimensions and event-specific filters | Full | Persisted event impact/sentiment plus category/dimension/date/customer filtering. |
| EVT-03 | Period/customer reporting scope | Full | Date/period and customer inputs drive recorded-work metrics. |
| EVT-04 | Recorded call, event, follow-up and pipeline metrics | Full | Metrics preserve source coverage and do not combine currencies. |
| EVT-05 | Complete reference chart set | Full | Recorded monthly calls, currency-separated pipeline, customer lifecycle, topic, territory, competitor and source charts share the same reporting scope. |
| EVT-06 | RAG indicators, period deltas and generated insight narrative | Full | Exact recorded risk-ratio thresholds, equal-length prior-window deltas and deterministic coverage-aware narrative; no inferred live account health or blended currencies. |
| EVT-07 | Cross-chart click-through filtering | Full | Chart selections update one linked scope and every chart/summary, with explicit active filters and reset. This does not add dashboard layout customization. |
| EVT-08 | Export computed analytics snapshot | Full | A JSON report records its scope and coverage. |

## REM: Personal reminders and scheduling

Independent-app source evidence: `apps/server/src/reminders.ts`, `apps/server/src/discovery.ts`, `apps/server/src/mailboxes.ts`, `apps/server/src/chats.ts`, `apps/server/src/source-admission.ts`, `apps/server/src/github-work.ts`, `apps/web/src/components/Reminders.tsx`, `apps/web/src/components/GitHubWork.tsx`, `apps/web/src/components/NativeChats.tsx`, `apps/web/src/components/SourceAdmission.tsx`.

UI evidence: [reminders](ui-evidence/screenshots/054-reminders.png), [reminder-editor](ui-evidence/screenshots/055-reminder-editor.png), [schedules](ui-evidence/screenshots/056-schedules.png), [schedule-editor](ui-evidence/screenshots/057-schedule-editor.png), [source-discovery](ui-evidence/screenshots/104-source-discovery.png), [source-profile](ui-evidence/screenshots/105-source-profile.png), [native-github-queue](ui-evidence/screenshots/122-native-github-queue.png), [native-github-policy](ui-evidence/screenshots/123-native-github-policy.png), [native-chat-sources](ui-evidence/screenshots/136-native-chat-sources.png), [source-admission](ui-evidence/screenshots/139-source-admission.png), [source-admission-history](ui-evidence/screenshots/140-source-admission-history.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| REM-01 | Separate private prioritized work queue | Full | Distinct from customer follow-ups and shared next steps. |
| REM-02 | Due dates, complete/dismiss/reopen and snooze | Full | Persisted manual lifecycle and urgency. |
| REM-03 | Explicit ordering inside priority buckets | Full | Server-owned move actions and stable positions. |
| REM-04 | Deletion/source tombstones | Full | Source identities remain suppressed after ordinary deletion. |
| REM-05 | Automatic message-source reminder discovery | Full | Native Slack/Teams and mailbox read policies and schedules produce owner-private original-request suggestions. Actual self/membership and workspace/tenant proof, private-access/copy guards, bounded diagnostics, retention and deletion/receipt suppression precede explicit private reminder review. |
| REM-06 | Automatic issue/PR work discovery | Full | Explicit fixed native repository read grants and durable schedules acquire proved current self responsibilities/reviews and commit-bound CI. Optional private reminders preserve tombstones/decisions; absent search hits are not closure, and older checks rotate fairly within bounds. |
| REM-07 | Reviewable source suggestions with partial-source diagnostics | Full | Dedicated owner-private native/mail/issue/mapped-profile batches persist atomic ordered one-shot admissions, explicit partial opt-in, exact per-child API/MCP approvals, idempotency/live-source dedup, capacity handling and per-source upstream diagnostics. Durable cancellation gates prevent queued/direct replay while preserving prior verified results and review requirements. |
| REM-08 | Bulk completed/reset operations | Full | Explicit complete-all, clear-completed and reset, retaining source suppression unless recapture is separately confirmed. |
| REM-09 | Configurable application heartbeat timeline | Full | Private persisted workflow ordering, initial delay, one-shot mode, interval controls and coalesced stable admission identities. |
| REM-10 | Missed-run admission recovery and deduplication | Full | Server schedules coalesce missed intervals and use persisted admission identities. |

## OPS: Desktop, data protection and operations

Independent-app source evidence: `apps/desktop/src/main.ts`, `apps/desktop/src/custody.ts`, `apps/desktop/src/preferences.ts`, `apps/desktop/src/recovery.ts`, `apps/desktop/src/updates.ts`, `apps/desktop/src/update-platform.ts`, `scripts/native-update-repository.ts`, `scripts/lib/native-package-policy.ts`, `apps/server/src/offline.ts`, `apps/server/src/auth.ts`, `apps/server/src/cryptography.ts`, `apps/server/src/errors.ts`, `apps/server/src/jobs.ts`, `apps/server/src/operator.ts`, `apps/server/src/operator/linux-storage.ts`, `apps/server/src/operator/service.ts`, `apps/server/src/operator/archive.ts`, `apps/server/src/operator/recovery.ts`, `apps/server/src/protected-storage.ts`, `apps/server/operator/index.html`, `packages/platform/src/protected-storage.ts`, `packages/platform/src/operational-log.ts`, `apps/web/src/components/Operations.tsx`, `apps/web/src/components/NativeProtection.tsx`, `apps/web/src/components/NativePreferences.tsx`, `apps/web/src/components/NativeUpdates.tsx`.

UI evidence: [sign-in](ui-evidence/screenshots/001-sign-in.png), [sign-in-error](ui-evidence/screenshots/002-sign-in-error.png), [operations](ui-evidence/screenshots/082-operations.png), [server-tasks](ui-evidence/screenshots/069-server-tasks.png), [core-export](ui-evidence/screenshots/100-core-export.png), [rotating-runtime-diagnostics](ui-evidence/screenshots/162-rotating-runtime-diagnostics.png), [operational-log-recovery](ui-evidence/screenshots/163-operational-log-recovery.png), [native-startup-preferences](ui-evidence/screenshots/167-native-startup-preferences.png), [native-profile-protection](ui-evidence/screenshots/168-native-profile-protection.png), [native-device-lock](ui-evidence/screenshots/169-native-device-lock.png), [native-offline-snapshot](ui-evidence/screenshots/170-native-offline-snapshot.png), [native-profile-recovery](ui-evidence/screenshots/171-native-profile-recovery.png), [native-update-verification](ui-evidence/screenshots/172-native-update-verification.png), [native-update-confirmation](ui-evidence/screenshots/173-native-update-confirmation.png), [operator-encrypted-storage](ui-evidence/screenshots/174-operator-encrypted-storage.png), [operator-restore-preview](ui-evidence/screenshots/175-operator-restore-preview.png), [operator-quarantined-recovery](ui-evidence/screenshots/176-operator-quarantined-recovery.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| OPS-01 | Sandboxed renderer and privileged-service boundary | Full | Node stays disabled with context isolation and sandboxing. The narrow named native bridge grants only explicit opaque selected-file operations after exact main-frame/origin and actual server user/workspace/session checks. SSO/subframes receive no bridge; no database, command, credential or arbitrary-path API is exposed. Business workflows remain server-owned. |
| OPS-02 | Stable actionable error codes | Full | Source-safe typed errors and request correlation IDs. |
| OPS-03 | Runtime/log diagnostics and support actions | Full | Server/native runtimes persist bounded private rotating allowlisted metadata without prompts, source bodies, labels, endpoint URLs, paths, credentials, exception text or peer-private records. Actual owner/workspace/request filtering, native diagnostic collection, corruption/degraded-state errors and independently validated downloads preserve privacy. Explicit recovery counts exact expired owned lease updates, cancels dependent source authority and checks log integrity/writability without queued/provider/uncertain-action replay. Native/browser journeys and the unchanged 390px threshold are verified. |
| OPS-04 | Encrypted saved integration credentials | Full | Server-owned context-bound encryption; credential values are not returned. |
| OPS-05 | Whole business-database encryption at rest | Full | The optional user-selected Linux/LUKS2 profile uses a separately launched trusted operator to verify the exact active mapper, LUKS UUID, kernel block topology, dedicated ext4 mount and no swap/hibernation/core-dump escape paths before starting immutable-image Compose services. Complete PGDATA/WAL/default tablespaces, server files, logs and keys bind to encrypted storage without missing-path, container-root or Docker-log fallback. Fresh original-operator-pinned installation/generation/launch receipts and lifetime maintenance fences gate real runtime work. No formatting/mounting or retroactive claim about conventional development volumes occurs. Synthetic Linux/Compose adapters and real admission/parser tests are not live-host certification. |
| OPS-06 | Local passphrase change, hint and single-use recovery kit | Full | Actual optional original-server/user/workspace-bound encrypted local profiles wrap a random data key using strong scrypt passphrase/recovery keys and authenticated AES-GCM. Current-passphrase/version-guarded changes, visible non-secret hints and atomic active-profile kit rotation preserve encrypted saved data; old kits cannot recover the new active version. Secrets never enter HTTP/model/logs/screenshots. Old archived copies retain their old keys; this is separate from server login and whole-PostgreSQL encryption. |
| OPS-07 | Automatic lock on OS lock/suspend | Full | Native manual/suspend and Electron-supported screen-lock signals dispose active local data keys, invalidate queued/in-flight derivations, revoke handles/cookies and replace remote content with bundled protected recovery. A controlled real late-derivation test proves no key resurrection. Server jobs remain independent; memory clearing is best effort, and screen-lock support follows the OS/Electron API rather than a claimed Linux desktop-lock certification. |
| OPS-08 | Tray, close-to-tray and launch-at-login preferences | Full | Actual versioned confirmed native tray/menu-bar preferences provide restore/lock/quit and admit close-to-tray only with a working entry outside quit. Installed packaged macOS/Windows login-item changes register only the current app with fixed original-server/profile arguments, require OS read-back and roll back or report uncertainty on failure. Development/unsupported clients do not edit login items; tests use synthetic OS adapters, not the real desktop. |
| OPS-09 | Unattended work without an open client | Full | Backend-owned jobs and schedules continue independently of the desktop window. |
| OPS-10 | Recovery/offline startup mode | Full | The bundled no-Node/CSP recovery page genuinely unlocks/recovers original encrypted committed core/selected-document copies after server shutdown and native restart. Pure read-only acquisition excludes credentials/configuration/jobs/outbound authority, guards exact owner/customer/document versions and refuses oversized scopes without truncation. Local search/view sends no network/model request or queued write. Cached facts remain last-authorized, not live membership/source proof; corrupt storage is preserved and explicit. |
| OPS-11 | Whole-state encrypted backup and restore UI | Full | A separately authenticated loopback operator UI quiesces the owned deployment, verifies the dedicated exact-schema clean PostgreSQL cluster, streams all database/business/key files with original IDs/modes/UID/GID through strong scrypt/AES-GCM, and downloads the exact authenticated encrypted archive. Restore authenticates every file into a fresh encrypted keep-both generation using original pinned images and source bindings. Isolated PostgreSQL invalidates sessions/OAuth/approval notifications, fails queued/active jobs, disables schedules and preserves dispatched writes as unknown before separate reviewed activation/start. No admin credential or peer-private export reaches ordinary workspace HTTP; no automatic replay or overwrite occurs. The explicit 48 GiB/100,000-record bound refuses oversized/linked/foreign storage without truncation. Actual encryption/file restoration, PostgreSQL quarantine/RLS and production UI are tested with synthetic Linux/Compose adapters. |
| OPS-12 | Safer in-app updates and signed installer lifecycle | Full | Online and bundled recovery controls use maintained TUF verification with authenticated bundled roots, sequential dual-authorized root rotation, retained role/version/expiry/hash state, bounded cookie-free downloads and no trust-reset or transport fallback. Exact platform/channel/app/version/digest and native publisher/signature/notarization policy are rechecked after explicit native confirmation. Consumed uncertain installer requests never replay; OS handoff is not installation proof or automatic self-replacement. Real root/publication tooling and fail-closed signing/notarization packaging preserve unsigned development defaults. Synthetic tests exercise actual TUF and simulated OS adapters, not live signing credentials or installation on a real device. |
| OPS-13 | Source-safe persistence/cancellation across navigation | Full | Leased durable tasks, explicit interrupted outcomes and no blind external-effect replay. |

## EXC: Deliberately omitted organization-specific assumptions

Independent-app source evidence: `AGENTS.md`, `README.md`, `docs/privacy.md`.

UI evidence: No UI equivalent.

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| EXC-01 | Employer-specific repository catalogs and sales-motion defaults | Excluded | Users configure their own optional service/repository scope; no private catalog is carried forward. |
| EXC-02 | Organization-specific warehouse schemas and account-team role recipes | Excluded | Private table names, identity mappings and fixed corporate role rules are not redistributed. |
| EXC-03 | Product-branded release sources and event campaign badges | Excluded | Generic product feeds replace one vendor's hard-coded release taxonomy and campaigns. |
| EXC-04 | Employer-specific career values/prompts and support routing | Excluded | Neutral private evidence and user instructions replace company process templates. |
| EXC-05 | Mandatory single-vendor assistant runtime/sign-in and source-code help route | Excluded | Independent model adapters and user-selected integrations replace an employer-linked runtime/help assumption. |
| EXC-06 | Preloaded product-specific trust/security content | Excluded | Questionnaire evidence is explicitly supplied by the user; no default vendor policy repository is seeded. |

## Independent additions and extensions

These are not counted as reference equivalents.

| ID | Added/extended capability | UI evidence | Source evidence |
| --- | --- | --- | --- |
| E01 | Decoupled shared backend and browser/thin-desktop monorepo | [overview](ui-evidence/screenshots/003-overview.png), [operations](ui-evidence/screenshots/082-operations.png) | `apps/server/src/app.ts` |
| E02 | Multi-user invitation/password and registered SSO access, including existing-account acceptance and account switching | [sign-in](ui-evidence/screenshots/001-sign-in.png), [invitations](ui-evidence/screenshots/083-invitations.png), [invitation-acceptance](ui-evidence/screenshots/101-invitation-acceptance.png) | `apps/server/src/auth.ts`, `apps/web/src/components/WorkspaceInvitation.tsx`, `tests/browser/invitations.spec.ts` |
| E03 | Workspace roles, forced tenant isolation and owner-private credentials | [invitations](ui-evidence/screenshots/083-invitations.png), [connectors](ui-evidence/screenshots/099-connectors.png) | `apps/server/src/database.ts` |
| E04 | Independent OpenAI/compatible/Anthropic/Gemini provider APIs | [provider-openai](ui-evidence/screenshots/086-provider-openai.png), [provider-compatible](ui-evidence/screenshots/089-provider-compatible.png), [provider-anthropic](ui-evidence/screenshots/087-provider-anthropic.png), [provider-gemini](ui-evidence/screenshots/088-provider-gemini.png) | `apps/server/src/providers.ts` |
| E05 | Native Slack, repository-scoped issue and Zendesk APIs | [api-options](ui-evidence/screenshots/084-api-options.png), [api-slack](ui-evidence/screenshots/094-api-slack.png), [api-github](ui-evidence/screenshots/095-api-github.png), [api-zendesk](ui-evidence/screenshots/096-api-zendesk.png) | `apps/server/src/api-catalog.ts` |
| E06 | Reviewed generic JSON REST operation definitions | [api-generic](ui-evidence/screenshots/097-api-generic.png) | `apps/server/src/api-tools.ts` |
| E07 | Per-operation API-first pairing and conditional MCP dispatch variants | [api-routing](ui-evidence/screenshots/098-api-routing.png), [api-approval](ui-evidence/screenshots/019-api-approval.png) | `apps/server/src/api-routing.ts` |
| E08 | Organization-scoped ticket workspace with private saved snapshots | [tickets](ui-evidence/screenshots/017-tickets.png), [ticket-mapping](ui-evidence/screenshots/018-ticket-mapping.png) | `apps/server/src/tickets.ts` |
| E09 | Manual demo environments with atomic draft customer/call references | [demos](ui-evidence/screenshots/015-demos.png), [demo-editor](ui-evidence/screenshots/016-demo-editor.png) | `apps/server/src/demos.ts` |
| E10 | Native private Google calendar alongside Outlook | [work-week](ui-evidence/screenshots/058-work-week.png), [calendar-connection](ui-evidence/screenshots/059-calendar-connection.png) | `apps/server/src/calendars.ts` |
| E11 | Source-checked private CFP research and proposed talk angles | [cfp-criteria](ui-evidence/screenshots/067-cfp-criteria.png), [cfp-report](ui-evidence/screenshots/068-cfp-report.png) | `apps/server/src/cfp.ts` |
| E12 | Durable server-side task leases, approvals and reconnectable progress | [server-tasks](ui-evidence/screenshots/069-server-tasks.png), [api-approval](ui-evidence/screenshots/019-api-approval.png) | `apps/server/src/jobs.ts` |
| E13 | Separate opportunity pipeline board and currency-safe reporting | [pipeline](ui-evidence/screenshots/009-pipeline.png), [analytics](ui-evidence/screenshots/065-analytics.png) | `apps/web/src/components/WorkspaceViews.tsx` |
| E14 | Bounded worker-thread document parsing on the backend | [rfi-import](ui-evidence/screenshots/034-rfi-import.png) | `apps/server/src/document-worker.ts` |

## Screenshot index

Full-size PNGs are supplied in the gallery and archive. Related actions can share one surface; a screenshot is not an extra capability count.

| Screenshot | Destination | Surface |
| --- | --- | --- |
| [sign-in](ui-evidence/screenshots/001-sign-in.png) | authentication | Password sign-in and optional SSO entry |
| [sign-in-error](ui-evidence/screenshots/002-sign-in-error.png) | authentication | Safe authentication error and retry |
| [overview](ui-evidence/screenshots/003-overview.png) | overview | Overview metrics, next steps and playbooks |
| [accounts](ui-evidence/screenshots/004-accounts.png) | accounts | Customer registry, fiscal scope and saved account context |
| [account-editor](ui-evidence/screenshots/005-account-editor.png) | accounts | Customer fields, catalog assignments, risks, aliases and domains |
| [crm-lookup](ui-evidence/screenshots/006-crm-lookup.png) | accounts | Structured API/MCP account lookup and observed-field mapping |
| [mcp-approval](ui-evidence/screenshots/007-mcp-approval.png) | runs | Exact MCP tool identity and argument approval |
| [crm-review](ui-evidence/screenshots/008-crm-review.png) | accounts | Observed CRM candidate review before applying shared fields |
| [pipeline](ui-evidence/screenshots/009-pipeline.png) | pipeline | Opportunity stages, next decisions and original currencies |
| [opportunity-editor](ui-evidence/screenshots/010-opportunity-editor.png) | pipeline | Opportunity value, currency, stage and next action form |
| [engagements](ui-evidence/screenshots/011-engagements.png) | engagements | Recorded calls and draft/scheduled/completed state |
| [call-editor](ui-evidence/screenshots/012-call-editor.png) | engagements | Call metadata, state, date and document bindings |
| [call-workspace](ui-evidence/screenshots/013-call-workspace.png) | engagements | Call transcript selection, preparation and extraction actions |
| [transcripts](ui-evidence/screenshots/014-transcripts.png) | engagements | Bound transcript inspection and manual/file ingestion |
| [demos](ui-evidence/screenshots/015-demos.png) | demos | Manual environment registry with customer and call links |
| [demo-editor](ui-evidence/screenshots/016-demo-editor.png) | demos | Manual demo fields and draft-reference creation controls |
| [tickets](ui-evidence/screenshots/017-tickets.png) | tickets | Saved organization-scoped Zendesk ticket evidence and filters |
| [ticket-mapping](ui-evidence/screenshots/018-ticket-mapping.png) | tickets | Saved API/MCP ticket source, organization identity and field paths |
| [api-approval](ui-evidence/screenshots/019-api-approval.png) | tickets | Actual API method, credential-free URL and exact request approval |
| [next-steps](ui-evidence/screenshots/020-next-steps.png) | tasks | Shared customer-linked and general next steps |
| [next-step-editor](ui-evidence/screenshots/021-next-step-editor.png) | tasks | Task ownership scope and optional due date |
| [follow-ups](ui-evidence/screenshots/022-follow-ups.png) | followups | Source-grounded follow-up drafts, lifecycle and task checklists |
| [follow-up-evidence](ui-evidence/screenshots/023-follow-up-evidence.png) | followups | Verbatim original grounding and source identity |
| [follow-up-review](ui-evidence/screenshots/024-follow-up-review.png) | followups | Manual content/channel/status/checklist review without sending |
| [feedback](ui-evidence/screenshots/025-feedback.png) | feedback | Quoted product feedback with manual review/link/resolution state |
| [drafts](ui-evidence/screenshots/026-drafts.png) | drafts | Saved playbook output and human review/export actions |
| [draft-editor](ui-evidence/screenshots/027-draft-editor.png) | drafts | Saved draft text editing without outbound effects |
| [vault](ui-evidence/screenshots/028-vault.png) | vault | Server Note Vault, Markdown preview and explicit synchronization |
| [vault-editor](ui-evidence/screenshots/029-vault-editor.png) | vault | Relative Markdown path, customer/type bindings and projection |
| [rfi](ui-evidence/screenshots/030-rfi.png) | rfi | Customer/shared questionnaire, selected sources and answer proposal |
| [rfi-workspace-editor](ui-evidence/screenshots/031-rfi-workspace-editor.png) | rfi | RFI workspace scope and description |
| [rfi-question-editor](ui-evidence/screenshots/032-rfi-question-editor.png) | rfi | Question, category, saved answer and review state |
| [rfi-evidence-editor](ui-evidence/screenshots/033-rfi-evidence-editor.png) | rfi | Explicit source text and evidence URL |
| [rfi-import](ui-evidence/screenshots/034-rfi-import.png) | rfi | Questionnaire/evidence formats and parser limits |
| [rfi-review](ui-evidence/screenshots/035-rfi-review.png) | rfi | Cited answer review and explicit application |
| [career-reflections](ui-evidence/screenshots/036-career-reflections.png) | career | Private period/question workspace and saved answer |
| [career-period](ui-evidence/screenshots/037-career-period.png) | career | Private review period editor |
| [career-question](ui-evidence/screenshots/038-career-question.png) | career | Private reflection question editor |
| [career-review](ui-evidence/screenshots/039-career-review.png) | career | Uncommitted reflection proposal and reviewed apply/discard |
| [career-evidence](ui-evidence/screenshots/040-career-evidence.png) | career | Private selected evidence library |
| [career-evidence-editor](ui-evidence/screenshots/041-career-evidence-editor.png) | career | Private evidence text and source URL form |
| [career-impact](ui-evidence/screenshots/042-career-impact.png) | career | Evidence-backed impact ledger and recorded-work capture |
| [career-impact-editor](ui-evidence/screenshots/043-career-impact-editor.png) | career | Manual impact outcome, date and evidence binding |
| [career-goals](ui-evidence/screenshots/044-career-goals.png) | career | Promotion goals and explicit progress contributions |
| [career-goal-editor](ui-evidence/screenshots/045-career-goal-editor.png) | career | Promotion goal, dates, status and manual progress override |
| [career-contribution](ui-evidence/screenshots/046-career-contribution.png) | career | Explicit goal/evidence association and progress points |
| [career-weekly](ui-evidence/screenshots/047-career-weekly.png) | career | Validated completed-week private impact draft |
| [memory-work](ui-evidence/screenshots/048-memory-work.png) | memory | Private work/customer memory and retention indicators |
| [memory-editor](ui-evidence/screenshots/049-memory-editor.png) | memory | Explicit fact/preference and customer/purpose scope |
| [memory-forget](ui-evidence/screenshots/050-memory-forget.png) | memory | Source suppression confirmation without source deletion |
| [memory-career](ui-evidence/screenshots/051-memory-career.png) | memory | Separated private career memory |
| [release-radar](ui-evidence/screenshots/052-release-radar.png) | releases | Configured feed cache, source summaries and favorites |
| [release-feed-editor](ui-evidence/screenshots/053-release-feed-editor.png) | releases | Organization-neutral JSON/RSS/Atom source form |
| [reminders](ui-evidence/screenshots/054-reminders.png) | reminders | Private priorities, due dates, snooze, order and history |
| [reminder-editor](ui-evidence/screenshots/055-reminder-editor.png) | reminders | Reminder content, priority, lifecycle and due date |
| [schedules](ui-evidence/screenshots/056-schedules.png) | reminders | Durable interval schedules with run/pause/delete controls |
| [schedule-editor](ui-evidence/screenshots/057-schedule-editor.png) | reminders | Previously admitted workflow and interval configuration |
| [work-week](ui-evidence/screenshots/058-work-week.png) | week | Private Google/Outlook event cache and deterministic focus suggestions |
| [calendar-connection](ui-evidence/screenshots/059-calendar-connection.png) | week | Calendar provider and separately requested write scope |
| [calendar-block-editor](ui-evidence/screenshots/060-calendar-block-editor.png) | week | Self-only focus block title, calendar and description |
| [calendar-confirmation](ui-evidence/screenshots/061-calendar-confirmation.png) | week | Persisted single-use calendar write confirmation and zoned/UTC details |
| [calendar-reconciliation](ui-evidence/screenshots/062-calendar-reconciliation.png) | week | Uncertain external write reconciliation without retrying |
| [events](ui-evidence/screenshots/063-events.png) | events | Recorded field events, customer associations and outcomes |
| [event-editor](ui-evidence/screenshots/064-event-editor.png) | events | Event dates, category, attendees, customer scope and outcomes |
| [analytics](ui-evidence/screenshots/065-analytics.png) | events | Period/customer reporting with separate-currency pipeline and source coverage |
| [chat](ui-evidence/screenshots/066-chat.png) | assistant | Private saved research conversation, source controls and workflow links |
| [cfp-criteria](ui-evidence/screenshots/067-cfp-criteria.png) | cfp | Explicit private speaking criteria and approved-source selection |
| [cfp-report](ui-evidence/screenshots/068-cfp-report.png) | cfp | Source-checked private CFP report with observed links, quotes and coverage |
| [server-tasks](ui-evidence/screenshots/069-server-tasks.png) | runs | Durable private task history, progress, errors and result references |
| [appearance-light](ui-evidence/screenshots/070-appearance-light.png) | settings | Light appearance, saved/system controls and shared settings context |
| [appearance-dark](ui-evidence/screenshots/071-appearance-dark.png) | settings | Settings-only dark-mode switch and semantic palette |
| [overview-dark](ui-evidence/screenshots/072-overview-dark.png) | overview | Complete dark-mode application shell and overview |
| [navigation-collapsed](ui-evidence/screenshots/073-navigation-collapsed.png) | overview | Collapsible customer, product, work, event and meta groups with pinned Chat |
| [catalogs](ui-evidence/screenshots/074-catalogs.png) | settings | Shared customer catalogs and complete fiscal hierarchy |
| [fiscal-year-editor](ui-evidence/screenshots/075-fiscal-year-editor.png) | settings | Fiscal year creation and explicit active-account carry-forward |
| [catalog-executive](ui-evidence/screenshots/076-catalog-executive.png) | settings | Configurable executive metadata |
| [catalog-territory](ui-evidence/screenshots/077-catalog-territory.png) | settings | Configurable territory metadata |
| [catalog-topic](ui-evidence/screenshots/078-catalog-topic.png) | settings | Configurable topic metadata |
| [catalog-competitor](ui-evidence/screenshots/079-catalog-competitor.png) | settings | Configurable competitor metadata |
| [catalog-partner](ui-evidence/screenshots/080-catalog-partner.png) | settings | Configurable partner metadata |
| [ai-customization](ui-evidence/screenshots/081-ai-customization.png) | settings | Private model tiers, workflow wording, run budgets and memory retention |
| [operations](ui-evidence/screenshots/082-operations.png) | settings | Client/server health and source-safe diagnostic download controls |
| [invitations](ui-evidence/screenshots/083-invitations.png) | settings | Workspace invitation roles and single-use account admission |
| [api-options](ui-evidence/screenshots/084-api-options.png) | settings | Native API choices and configurable REST beside MCP |
| [providers](ui-evidence/screenshots/085-providers.png) | settings | Saved provider availability and model discovery controls |
| [provider-openai](ui-evidence/screenshots/086-provider-openai.png) | settings | OpenAI endpoint, key and model/reasoning controls |
| [provider-anthropic](ui-evidence/screenshots/087-provider-anthropic.png) | settings | Anthropic endpoint, key and model/reasoning controls |
| [provider-gemini](ui-evidence/screenshots/088-provider-gemini.png) | settings | Gemini endpoint, key and model/reasoning controls |
| [provider-compatible](ui-evidence/screenshots/089-provider-compatible.png) | settings | OpenAI-compatible endpoint, key and model/reasoning controls |
| [model-list](ui-evidence/screenshots/090-model-list.png) | settings | Models returned by the configured endpoint |
| [mcp-editor](ui-evidence/screenshots/091-mcp-editor.png) | settings | Trusted MCP endpoint and credential source editor |
| [mcp-oauth](ui-evidence/screenshots/092-mcp-oauth.png) | settings | Registered OAuth client, issuer and scopes without ambient sign-in |
| [tool-selection](ui-evidence/screenshots/093-tool-selection.png) | settings | Live discovered schemas, permission hints and explicit tool grants |
| [api-slack](ui-evidence/screenshots/094-api-slack.png) | settings | Slack native API authentication and operation-review setup |
| [api-github](ui-evidence/screenshots/095-api-github.png) | settings | GitHub native API authentication and operation-review setup |
| [api-zendesk](ui-evidence/screenshots/096-api-zendesk.png) | settings | Zendesk native API authentication and operation-review setup |
| [api-generic](ui-evidence/screenshots/097-api-generic.png) | settings | Reviewed non-executable JSON REST operation definitions |
| [api-routing](ui-evidence/screenshots/098-api-routing.png) | settings | Per-operation API preference, variant selectors and observed-field mappings |
| [connectors](ui-evidence/screenshots/099-connectors.png) | settings | API/MCP coexistence, credential availability and explicit enablement |
| [core-export](ui-evidence/screenshots/100-core-export.png) | settings | Core JSON export boundary versus full server backup |
| [invitation-acceptance](ui-evidence/screenshots/101-invitation-acceptance.png) | authentication | Invitation-only account creation with password and optional SSO |
| [reader-role](ui-evidence/screenshots/102-reader-role.png) | demos | Shared demo visibility with read-only controls for a viewer |
| [private-owner-boundary](ui-evidence/screenshots/103-private-owner-boundary.png) | career | Private career data is not visible to a different workspace user |
| [source-discovery](ui-evidence/screenshots/104-source-discovery.png) | discovery | Original source evidence, private suggestions and explicit domain review |
| [source-profile](ui-evidence/screenshots/105-source-profile.png) | discovery | Pinned source-purpose mapping and derived arguments |
| [daily-priorities](ui-evidence/screenshots/106-daily-priorities.png) | daily | Deterministic recorded priorities, explanations and private history |
| [daily-scheduling](ui-evidence/screenshots/107-daily-scheduling.png) | daily | Weekday/leave-aware daily schedule admission |
| [career-files](ui-evidence/screenshots/108-career-files.png) | career | Private Markdown projection, external-write conflict state and history |
| [career-catch-up](ui-evidence/screenshots/109-career-catch-up.png) | career | Completed-week private catch-up with bounded retries and Markdown artifacts |
| [personal-navigation](ui-evidence/screenshots/110-personal-navigation.png) | settings | Owner-private navigation, shortcuts and setup controls |
| [guided-setup](ui-evidence/screenshots/111-guided-setup.png) | settings | Real role/provider/source setup without seeded production records |
| [product-tour](ui-evidence/screenshots/112-product-tour.png) | overview | Replayable anchored product walkthrough |
| [notification-center](ui-evidence/screenshots/113-notification-center.png) | overview | Owner-private durable notifications and grouped error history |
| [app-help](ui-evidence/screenshots/114-app-help.png) | overview | Committed independent app help and source-safe support cards |
| [native-account-team-confirmation](ui-evidence/screenshots/115-native-account-team-confirmation.png) | accounts | Observed native self/role and exact immutable account-team request |
| [native-account-team-history](ui-evidence/screenshots/116-native-account-team-history.png) | accounts | Native-confirmed self membership and owner-private outcome history |
| [api-salesforce](ui-evidence/screenshots/117-api-salesforce.png) | settings | Instance/version configuration without private organization or role defaults |
| [native-inbox-review](ui-evidence/screenshots/118-native-inbox-review.png) | discovery | Native self/sender/customer proof with original private mailbox review choices |
| [native-mailbox-policy](ui-evidence/screenshots/119-native-mailbox-policy.png) | discovery | Explicit native read cadence, copy-safe scope, triage and reply controls |
| [native-mailbox-draft-confirmation](ui-evidence/screenshots/120-native-mailbox-draft-confirmation.png) | followups | Exact owned mailbox, customer recipients and reviewed unsent draft body |
| [native-mailbox-draft-history](ui-evidence/screenshots/121-native-mailbox-draft-history.png) | followups | Native-verified unsent draft and durable one-use outcome history |
| [native-github-queue](ui-evidence/screenshots/122-native-github-queue.png) | daily | Proved native self responsibilities, exact-commit CI, private scores and decisions |
| [native-github-policy](ui-evidence/screenshots/123-native-github-policy.png) | daily | Explicit fixed repository read consent without generic tool or external-write authority |
| [feedback-release-check](ui-evidence/screenshots/124-feedback-release-check.png) | feedback | Private native closure and exact quoted release-note references awaiting review |
| [feedback-resolution-review](ui-evidence/screenshots/125-feedback-resolution-review.png) | feedback | Human-reviewed issue-closure basis with fresh native and stale-feedback guards |
| [calendar-alternate](ui-evidence/screenshots/126-calendar-alternate.png) | week | Separate approved self-participant alternate week, never automatic API failover or native write proof |
| [calendar-analysis](ui-evidence/screenshots/127-calendar-analysis.png) | week | Persisted native availability analysis, acknowledgement and target-week schedule controls |
| [native-invitation-confirmation](ui-evidence/screenshots/128-native-invitation-confirmation.png) | week | Exact self-only invitation response, native organizer and unchanged guest authority |
| [native-invitation-history](ui-evidence/screenshots/129-native-invitation-history.png) | week | Native-confirmed participant-only response and non-replayable outcome history |
| [native-career-evidence](ui-evidence/screenshots/130-native-career-evidence.png) | career | Explicit private dated native metadata, review status and no-inferred-impact limitations |
| [career-source-provenance](ui-evidence/screenshots/131-career-source-provenance.png) | career | Reviewed source versions/provenance and automatically mirrored private evidence ledger |
| [note-ingestion](ui-evidence/screenshots/132-note-ingestion.png) | vault | Bound completed-call note ingestion, independent workflow receipts and automatic source controls |
| [note-template](ui-evidence/screenshots/133-note-template.png) | settings | Real safe-placeholder Markdown scaffold editor, independent from model instructions |
| [portable-skills](ui-evidence/screenshots/134-portable-skills.png) | settings | Real neutral Agent Skill bundle export and private preference-only import controls |
| [legacy-memory-review](ui-evidence/screenshots/135-legacy-memory-review.png) | memory | Owner-private legacy quarantine and explicit Career/Work scope review, not automatic recall |
| [native-chat-sources](ui-evidence/screenshots/136-native-chat-sources.png) | discovery | Original native Slack/Teams requester, recipient, conversation privacy and owner-private review |
| [native-chat-private-policy](ui-evidence/screenshots/137-native-chat-private-policy.png) | discovery | Separate private/direct read consent, native bounds, retention and automatic admission |
| [native-chat-private-share](ui-evidence/screenshots/138-native-chat-private-share.png) | discovery | Additional explicit private-to-customer sharing consent, never automatic promotion of triage |
| [source-admission](ui-evidence/screenshots/139-source-admission.png) | discovery | Durable selected-source collection with unchanged native/MCP permissions and explicit partial policy |
| [source-admission-history](ui-evidence/screenshots/140-source-admission-history.png) | discovery | Independent source jobs, immutable admission identities and per-source results without auto-accepting suggestions |
| [private-native-triage](ui-evidence/screenshots/141-private-native-triage.png) | daily | Bounded native authored-message groups and source observations stay private to the return review |
| [native-gong-policy](ui-evidence/screenshots/142-native-gong-policy.png) | discovery | Native trusted identity, commercial/participant scopes and durable missing-transcript scout policy |
| [public-incident-policy](ui-evidence/screenshots/143-public-incident-policy.png) | discovery | Fixed unauthenticated public page/component/service-term grant, not customer impact inference |
| [native-gong-recovery](ui-evidence/screenshots/144-native-gong-recovery.png) | engagements | Complete uniquely proved saved-meeting recording stays pending until shared import review |
| [native-gong-import](ui-evidence/screenshots/145-native-gong-import.png) | engagements | Fresh native privacy, participant, CRM, saved-version and exact pending-evidence confirmation |
| [native-gong-context](ui-evidence/screenshots/146-native-gong-context.png) | discovery | Private commercial/customer/participant-qualified historical context never becomes another meeting |
| [generation-source-plan](ui-evidence/screenshots/147-generation-source-plan.png) | followups | Per-run shared-context selection retains exact generic approvals and native source qualifications |
| [generation-source-coverage](ui-evidence/screenshots/148-generation-source-coverage.png) | followups | Real separately gathered profile, complete recording and native incident provenance with original-source guards |
| [proactive-prep-policy](ui-evidence/screenshots/149-proactive-prep-policy.png) | engagements | Explicit customer/model/native-calendar lead-window policy with durable task and no-overwrite bounds |
| [proactive-prep-outcomes](ui-evidence/screenshots/150-proactive-prep-outcomes.png) | engagements | Actual claimed child task produces a projected linked briefing, not a duplicate call or placeholder |
| [native-account-baseline-policy](ui-evidence/screenshots/151-native-account-baseline-policy.png) | daily | Observed native actor, exact verified account pins and fixed amount/currency read consent |
| [native-account-changes](ui-evidence/screenshots/152-native-account-changes.png) | daily | Actual native opportunity/currency endpoints, ranked deltas and explicit no-backdating/no-ARR limits |
| [native-daily-wrapup](ui-evidence/screenshots/153-native-daily-wrapup.png) | daily | Actual native recording attendance remains separate from recorded completion and calendar acceptance |
| [wrapup-backfill](ui-evidence/screenshots/154-wrapup-backfill.png) | daily | Human original notes replace only a pristine scaffold under current call/document guards |
| [live-return-source-plan](ui-evidence/screenshots/155-live-return-source-plan.png) | daily | Exact private native/public-feed selection, authorization generations, partial policy and no shared write grant |
| [live-return-source-outcomes](ui-evidence/screenshots/156-live-return-source-outcomes.png) | daily | Actual parent-bound native source tasks complete before the private return snapshot, without old-cache substitution |
| [chat-source-default](ui-evidence/screenshots/157-chat-source-default.png) | assistant | Default semantic reviewed-capability planning with explicit/all/source-free controls |
| [chat-source-plan](ui-evidence/screenshots/158-chat-source-plan.png) | assistant | Durable private semantic plan with actual selected capabilities, excluded scope and exact-call approval boundary |
| [model-capability-unknown](ui-evidence/screenshots/159-model-capability-unknown.png) | assistant | Live catalog identity without fabricated reasoning support or automatic inference |
| [model-capability-consent](ui-evidence/screenshots/160-model-capability-consent.png) | assistant | Explicit bounded synthetic setting and invalid-value probe consent, without customer context or tools |
| [model-capability-observed](ui-evidence/screenshots/161-model-capability-observed.png) | assistant | Private model-bound observed reasoning with real telemetry, parameter validation and independent expiry |
| [rotating-runtime-diagnostics](ui-evidence/screenshots/162-rotating-runtime-diagnostics.png) | settings | Actual runtime health, bounded private source-safe rotating logs and explicit degraded/recovery guidance |
| [operational-log-recovery](ui-evidence/screenshots/163-operational-log-recovery.png) | settings | Exact request correlation and real interrupted-lease/log integrity recovery without queued or uncertain-action replay |
| [native-local-vault](ui-evidence/screenshots/164-native-local-vault.png) | vault | Actual hidden native folder inventory and exact reviewed sharing scope with synthetic picker |
| [native-editor-mirror](ui-evidence/screenshots/165-native-editor-mirror.png) | vault | Real scoped native mirror, default-editor action and keep-both conflict copy with a synthetic opener |
| [native-call-relink](ui-evidence/screenshots/166-native-call-relink.png) | engagements | Actual native note launch and moved-file relinking preserve saved call/customer/hash/provenance |
| [native-startup-preferences](ui-evidence/screenshots/167-native-startup-preferences.png) | settings | Actual native versioned tray/close/startup controls with explicit confirmation and unsupported-development login gating |
| [native-profile-protection](ui-evidence/screenshots/168-native-profile-protection.png) | settings | Actual owner-bound encrypted snapshot, passphrase/hint lifecycle and secret-free recovery controls |
| [native-device-lock](ui-evidence/screenshots/169-native-device-lock.png) | settings | Real OS lock signal drops active keys and replaces remote content with bundled protected recovery |
| [native-offline-snapshot](ui-evidence/screenshots/170-native-offline-snapshot.png) | settings | Actual encrypted committed data remains usable read-only after the real fixture server is stopped |
| [native-profile-recovery](ui-evidence/screenshots/171-native-profile-recovery.png) | settings | Actual offline restart and single-use active-profile recovery preserve original encrypted data without exposing a kit |
| [native-update-verification](ui-evidence/screenshots/172-native-update-verification.png) | settings | Actual maintained TUF client, role/root/digest validation and verified installer state through a synthetic OS bridge |
| [native-update-confirmation](ui-evidence/screenshots/173-native-update-confirmation.png) | settings | Exact real TUF target/version/hash approval before separately simulated native OS confirmation and handoff |
| [operator-encrypted-storage](ui-evidence/screenshots/174-operator-encrypted-storage.png) | operator | Real separate operator authentication, signed receipt/key custody and full encrypted archive catalog with synthetic Linux/Compose proof adapters |
| [operator-restore-preview](ui-evidence/screenshots/175-operator-restore-preview.png) | operator | Actual encrypted archive digest and original installation-bound restore review, before any passphrase or exact source-fencing approval |
| [operator-quarantined-recovery](ui-evidence/screenshots/176-operator-quarantined-recovery.png) | operator | Real authenticated AES-GCM full-state restore into a keep-both encrypted generation, stopped and pending separate reviewed activation; Linux/Compose adapters remain synthetic |

## Reproduce the evidence

```sh
npm run build
OFE_CAPTURE_UI_GALLERY=1 npm run test:browser -- tests/browser/ui-gallery.spec.ts --workers=1
OFE_CAPTURE_NATIVE_GALLERY=1 npm run test:desktop -- tests/desktop/native-files.spec.ts
OFE_CAPTURE_NATIVE_CUSTODY=1 npm run test:desktop -- tests/desktop/custody.spec.ts
OFE_CAPTURE_UPDATES_GALLERY=1 npm run test:browser -- tests/browser/native-updates.spec.ts
OFE_CAPTURE_OPERATOR_GALLERY=1 npm run test:browser -- tests/browser/operator-recovery.spec.ts
node scripts/build-coverage-report.mjs
```

The capture refuses live external source requests, creates disposable local fixtures and never opens a real user profile. Configure the existing local PostgreSQL test setup first. Normal regression runs skip the opt-in gallery; they do not depend on documentation capture. The report builder checks row totals, source/evidence references, PNG dimensions, PDF text and archive contents.
