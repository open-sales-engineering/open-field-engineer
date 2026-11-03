# Functionality coverage and UI evidence

Open Field Engineer 0.2.0 / code snapshot `f72ce9700e3c9dfe896966aaca386f302663ae0d`.
Reference functional contract: local desktop reference 0.0.12, reviewed read-only.
Generated 2026-11-03. This report is independently written in provider-neutral terms.

## Result

**This is not 1:1 parity.** 73 full, 33 partial, 86 missing and 6 intentionally excluded capability bundles total **198** reference bundles. 14 independent enhancements are reported separately and do not inflate reference coverage.

| Classification | Count |
| --- | ---: |
| Full equivalents | 73 |
| Partial foundations | 33 |
| Missing equivalents | 86 |
| Intentionally excluded assumptions | 6 |
| Reference inventory total | 198 |
| In-scope reference bundles | 192 |
| New/extended capabilities, separate from the denominator | 14 |
| Captured UI surfaces | 103 |
| App destinations represented | 22 |

## Method and evidence limits

A normalized inventory of the local reference application's documented functional contract and visible feature registry. Counts are capability bundles, not lines of code, buttons, or a certification of live vendor integrations. Reference implementation text, prompts, assets and organization-specific identifiers are not redistributed.

Each row counts one independently reviewable user outcome or closely related control bundle, not every implementation detail. Full means an equivalent outcome, not identical architecture or pixels. Partial is never treated as full. No weighted percentage or invented overall completion score is used. Missing and intentionally omitted features have no fabricated screenshot.

The reference inventory covers its documented feature families and visible feature registry. It is not a certification of the reference build or a mathematically exhaustive count of all source functions. Private source text, identifiers, prompts and assets are not included. The independent app was inspected directly, including gaps where backend support has no equivalent UI.

All 103 PNGs come from a running production web build with isolated synthetic database/model/source fixtures. Every current app destination is represented, with significant nested editors, review dialogs and configuration surfaces. There were zero uncaught page errors and zero live external tenant requests. Calendar responses are transport fixtures, not a live vendor sign-in. Screenshots prove rendered states and controls, not production tenancy, licensing or every behavioral edge case.

## Neutrality check

First-party tracked source, documentation and generated report text were checked for inherited private-project/process references and company-affiliation claims. An obsolete repository-specific test string was replaced with a neutral preset-shape assertion. The project remains independently authored and provider-neutral. Optional issue/service integrations, public API documentation, hosting URLs and required dependency/license metadata are not assertions of affiliation. No reference implementation code, prompts, screenshots or private catalogs are redistributed.

## Largest remaining gaps

- Daily priorities, end-of-day backfill and return-from-leave briefs have no dedicated equivalent.
- Automatic mailbox/chat-request/transcript discovery, reply detection and source-specific call intelligence are not implemented.
- CRM lookup/review is usable, but verified opportunity valuation, paid-seat snapshots and account-team writes remain absent.
- Release contact/catalog metadata exists in the backend but lacks a complete UI editor or automatic discovery coordinator.
- Feedback has review-state controls but no dedicated issue-URL editor/find/create workflow; generic issue tools are separate.
- Persistent memory is recalled by general research, not automatically injected into preparation, extraction, questionnaire or career drafting.
- Calendar data uses a list rather than the reference draggable grid; invitation responses, day-off classification and local event corrections are absent.
- Core JSON export is not a full encrypted backup/restore. Whole-database encryption, local recovery kits, tray/login-item settings and in-app updates are not provided.
- Private career export includes broader notebook/proposal records rather than only saved reflection answers.
- Generic API/MCP configuration is not counted as a ready-to-use domain integration, and screenshots do not certify live vendor permissions.

## Coverage by family

| Family | Full | Partial | Missing | Excluded | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Workspace navigation and first-run experience | 2 | 3 | 5 | 0 | 10 |
| Customers, catalogs and fiscal scope | 5 | 3 | 4 | 0 | 12 |
| CRM enrichment and commercial data | 4 | 1 | 5 | 0 | 10 |
| Calls and transcripts | 4 | 1 | 6 | 0 | 11 |
| Daily priorities, wrap-up and return briefs | 0 | 0 | 8 | 0 | 8 |
| Customer follow-ups | 4 | 1 | 11 | 0 | 16 |
| Product feedback | 3 | 1 | 4 | 0 | 8 |
| Release intelligence | 2 | 3 | 6 | 0 | 11 |
| Work week and calendar actions | 6 | 2 | 5 | 0 | 13 |
| Note Vault and call preparation | 4 | 2 | 6 | 0 | 12 |
| Private reflections | 5 | 3 | 1 | 0 | 9 |
| Impact ledger, goals and weekly output | 4 | 3 | 2 | 0 | 9 |
| Questionnaires and evidence-backed answers | 6 | 1 | 1 | 0 | 8 |
| Persistent memory | 5 | 2 | 4 | 0 | 11 |
| Research chat and model controls | 5 | 3 | 5 | 0 | 13 |
| Events and analytics | 4 | 2 | 2 | 0 | 8 |
| Personal reminders and scheduling | 5 | 1 | 4 | 0 | 10 |
| Desktop, data protection and operations | 5 | 1 | 7 | 0 | 13 |
| Deliberately omitted organization-specific assumptions | 0 | 0 | 0 | 6 | 6 |

## Classification definitions

- **Full:** Implemented equivalent user outcome in the independent architecture; not a claim of identical source, pixels or vendor tenancy.
- **Partial:** A usable foundation exists, but named behavior, automation, UI or source-specific controls remain incomplete.
- **Missing:** No dedicated equivalent implementation was found. Generic tools or a visible menu do not count as completion.
- **Excluded:** Deliberately not carried forward because the behavior depends on one organization's defaults, private sources or runtime assumptions.

## UX: Workspace navigation and first-run experience

Independent-app source evidence: `apps/web/src/navigation.ts`, `apps/web/src/components/SidebarNavigation.tsx`, `apps/web/src/components/AppearanceSettings.tsx`, `apps/web/src/App.tsx`.

UI evidence: [overview](ui-evidence/screenshots/003-overview.png), [appearance-light](ui-evidence/screenshots/070-appearance-light.png), [appearance-dark](ui-evidence/screenshots/071-appearance-dark.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| UX-01 | Overview of recorded work and next actions | Full | Recorded metrics, next steps, recent completed engagements and reusable playbooks. |
| UX-02 | User-configurable dashboard widgets and layouts | Missing | Overview is fixed; no drag/resize, per-widget limits or persisted layout editor. |
| UX-03 | Grouped navigation | Partial | Accessible collapsible groups are implemented; end-user reorder/rename/hide/group editing is not. |
| UX-04 | System/light/dark appearance | Full | Early theme bootstrap, saved switch, system reset and cross-tab/system updates. |
| UX-05 | Guided first-run workspace setup | Missing | Invitation/password/SSO setup exists, but no multi-step workspace onboarding wizard. |
| UX-06 | Replayable contextual product tour | Missing | No anchored tour or sample-only walkthrough. |
| UX-07 | Searchable settings navigation | Missing | Settings is a collection of panels, not a searchable section/control index. |
| UX-08 | Configurable application keyboard shortcuts | Missing | Native keyboard/disclosure accessibility is not a shortcut configuration system. |
| UX-09 | Feature-specific settings shortcuts | Partial | Selected screens link to Settings; no complete section-deep-linked shortcut registry. |
| UX-10 | Persistent notification center and actionable error history | Partial | Accessible notices and inline errors exist; no durable bell/history, grouped notifications or countdown controls. |

## CUS: Customers, catalogs and fiscal scope

Independent-app source evidence: `packages/contracts/src/index.ts`, `apps/server/src/catalog.ts`, `apps/web/src/components/RecordEditor.tsx`, `apps/web/src/components/Catalog.tsx`.

UI evidence: [accounts](ui-evidence/screenshots/004-accounts.png), [account-editor](ui-evidence/screenshots/005-account-editor.png), [catalogs](ui-evidence/screenshots/074-catalogs.png), [fiscal-year-editor](ui-evidence/screenshots/075-fiscal-year-editor.png), [catalog-executive](ui-evidence/screenshots/076-catalog-executive.png), [catalog-territory](ui-evidence/screenshots/077-catalog-territory.png), [catalog-topic](ui-evidence/screenshots/078-catalog-topic.png), [catalog-competitor](ui-evidence/screenshots/079-catalog-competitor.png), [catalog-partner](ui-evidence/screenshots/080-catalog-partner.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| CUS-01 | Customer create/read/edit/delete | Full | Shared customer records, working-account selection and linked-record deletion boundaries. |
| CUS-02 | Lifecycle/status tracking and custom status configuration | Partial | A fixed neutral status enum exists; arbitrary configurable status catalogs and the full reference status set do not. |
| CUS-03 | Account executive, territory, topic and partner catalogs | Full | Editable neutral catalogs with record links and reference validation. |
| CUS-04 | Customer aliases, email domains, website and risk flags | Full | Persisted manual fields; this does not imply automatic discovery or verified identity enrichment. |
| CUS-05 | Fiscal year, half and quarter hierarchy | Full | Complete year/half/quarter creation, period assignments and hierarchical visibility. |
| CUS-06 | Automatic rollover and activity-triggered period assignment | Partial | Explicit fiscal-year creation can carry active accounts forward; no equivalent automatic startup/activity rollover coordinator. |
| CUS-07 | Categorized/tiered competitor catalog | Partial | Catalog category/tier and account selections exist; no independent per-category None/Unknown/Withheld response semantics. |
| CUS-08 | Competitor extraction and conservative alias matching | Missing | No automatic note/transcript catalog matching pipeline. |
| CUS-09 | Customer CSV import, column mapping and merge behavior | Missing | RFI file import is separate and does not implement customer imports. |
| CUS-10 | Customer CSV and multi-sheet workbook export | Missing | Core JSON export exists; it is not the reference customer/workbook export workflow. |
| CUS-11 | Automatic customer matching/discovery from meeting or mailbox evidence | Missing | Manual demo name matching is not external meeting/domain discovery. |
| CUS-12 | Ambiguous account choice instead of silent duplication | Full | Explicit CRM candidate selection and conservative exact-name draft-reference creation; no fuzzy identity guessing. |

## CRM: CRM enrichment and commercial data

Independent-app source evidence: `apps/server/src/integration-workflows.ts`, `apps/web/src/components/CrmEnrichment.tsx`, `apps/server/src/api-routing.ts`.

UI evidence: [crm-lookup](ui-evidence/screenshots/006-crm-lookup.png), [crm-review](ui-evidence/screenshots/008-crm-review.png), [mcp-approval](ui-evidence/screenshots/007-mcp-approval.png), [api-approval](ui-evidence/screenshots/019-api-approval.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| CRM-01 | Structured account lookup with explicit review/apply | Full | Observed API/MCP fields, bounded candidates and a separate shared-data application action. |
| CRM-02 | Persisted account identity pins later lookup | Full | Saved connector/account identity is reused instead of guessing from changed names. |
| CRM-03 | Observed recurring revenue with currency | Full | Numeric observed values require an observed currency; no model-estimated monetary fallback. |
| CRM-04 | Source-specific account/opportunity admission policy | Partial | Exact approvals and account-derived lookup values exist; no equivalent native commercial query grammar and opportunity-parent proof pipeline. |
| CRM-05 | Verified linked opportunity valuation and verification snapshots | Missing | Pipeline amounts are recorded values, not verified linked-opportunity calculations. |
| CRM-06 | Metered milestone valuation and deduplication | Missing | No dedicated milestone/discount/proration calculation workflow. |
| CRM-07 | Commercial tier, sales segment and paid-seat snapshots | Missing | No dedicated read-only snapshot fields and source-specific semantics. |
| CRM-08 | Account-team self-assignment/unassignment with audited role history | Missing | Generic approved API writes are not a dedicated account-team workflow. |
| CRM-09 | Durable enrichment result review after navigation | Full | Owner-private stored proposals and stale-account protection survive the initiating dialog. |
| CRM-10 | Saved customer account-plan issue association and call-note publishing | Missing | Optional issue API tools exist, but no dedicated customer-plan field/trust/provenance publication flow. |

## CALL: Calls and transcripts

Independent-app source evidence: `apps/server/src/calls.ts`, `apps/server/src/demos.ts`, `apps/web/src/components/CallWorkspace.tsx`, `apps/web/src/components/RecordEditor.tsx`.

UI evidence: [engagements](ui-evidence/screenshots/011-engagements.png), [call-editor](ui-evidence/screenshots/012-call-editor.png), [call-workspace](ui-evidence/screenshots/013-call-workspace.png), [transcripts](ui-evidence/screenshots/014-transcripts.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| CALL-01 | Customer-linked call records and metadata | Full | Date, duration, type, topic, notes, attendees/meeting fields and safe customer bindings. |
| CALL-02 | Distinct preparation and call-note document links | Full | Both document bindings are preserved independently. |
| CALL-03 | Manual/file transcript attachment and duplicate-content protection | Full | Bound transcripts and content-hash deduplication. |
| CALL-04 | Native editor launch and native attachment relinking | Missing | Server Markdown preview/export is not an OS editor/picker integration. |
| CALL-05 | Calendar-first meeting inventory and reviewed import | Missing | Calendar reads exist; no customer-call candidate preview/import pipeline. |
| CALL-06 | Targeted transcript recovery for one selected meeting | Missing | Transcripts must be supplied manually or through separately configured tools. |
| CALL-07 | Unattended post-meeting transcript scout | Missing | No provider-specific automatic transcript collection. |
| CALL-08 | Automatic customer/domain/topic matching for calls | Missing | No equivalent conservative external meeting matching/classification pipeline. |
| CALL-09 | Same-customer/day duplicate-call policy | Missing | Transcript content deduplication is different from duplicate-call inventory rules. |
| CALL-10 | Safe call reassignment and dependent-record scope | Full | Transcript/demo relationships prevent inconsistent reassignment; composite demo links enforce the same customer. |
| CALL-11 | Background call-processing progress across navigation | Partial | Generation uses durable jobs; automatic meeting inventory/scout operations are absent. |

## DAY: Daily priorities, wrap-up and return briefs

Independent-app source evidence: `apps/web/src/components/WorkspaceViews.tsx`, `apps/server/src/reminders.ts`.

UI evidence: [overview](ui-evidence/screenshots/003-overview.png), [reminders](ui-evidence/screenshots/054-reminders.png), [schedules](ui-evidence/screenshots/056-schedules.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| DAY-01 | Deterministic morning call-preparation/follow-up priorities | Missing | Overview lists work but does not calculate the reference morning priority model. |
| DAY-02 | Explanations, user overrides and historical morning snapshots | Missing | No dedicated scored daily-priority run/history model. |
| DAY-03 | Issue/PR responsibility scoring with snooze/ignore | Missing | Approved issue reads and manual reminders do not implement this queue. |
| DAY-04 | End-of-day meeting wrap-up and missing-note backfill | Missing | No dedicated attended-meeting wrap-up workflow. |
| DAY-05 | Weekday, leave and missed-run recovery rules for daily workflows | Missing | Generic interval schedules do not implement these date-aware workflows. |
| DAY-06 | Return-from-leave brief with release/follow-up/source sections | Missing | No dedicated return-brief screen, run history or source coordinator. |
| DAY-07 | Baseline/window account-change review and ranked numeric highlights | Missing | Generic API/MCP access is not a scoped historical change-comparison implementation. |
| DAY-08 | Private-message triage with copy-safe bounded summaries | Missing | No dedicated return-brief message grounding/copy-detection pipeline. |

## FUP: Customer follow-ups

Independent-app source evidence: `apps/server/src/calls.ts`, `apps/web/src/components/TranscriptOutputs.tsx`, `apps/server/src/memory.ts`.

UI evidence: [follow-ups](ui-evidence/screenshots/022-follow-ups.png), [follow-up-evidence](ui-evidence/screenshots/023-follow-up-evidence.png), [follow-up-review](ui-evidence/screenshots/024-follow-up-review.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| FUP-01 | Grounded follow-up extraction from call evidence | Full | Exact current-transcript quotations are required before storing generated items. |
| FUP-02 | Pending/sent/replied lifecycle | Full | Manual state records actions; it does not send communications. |
| FUP-03 | Email/chat channel classification and editable content | Full | Email and chat channel fields plus explicit content review. |
| FUP-04 | Task checklists with completion tracking | Full | Persisted checklist items and manual completion. |
| FUP-05 | Full-text follow-up search combined with status | Missing | The current screen exposes a status filter, not the reference full-text search. |
| FUP-06 | Iterative model refinement of the current answer | Missing | Manual review/edit is present; no dedicated refinement action using current response and original request. |
| FUP-07 | Analyze sent examples and approve learned writing style | Missing | Additional workflow instructions are not an approved learned-style pipeline. |
| FUP-08 | Combined saved and external context for drafting | Partial | Saved call/CRM facts exist; this workflow does not inject persistent memory or run the reference source-separated external acquisition sequence. |
| FUP-09 | Automatic service-incident correlation | Missing | No built-in incident-feed correlation for customer drafts. |
| FUP-10 | Dedicated remote call-intelligence enrichment | Missing | Generic connectors do not implement verified account/participant discovery. |
| FUP-11 | Create a reviewed mailbox draft without sending | Missing | Generic declared API operations are not a dedicated recipient/body confirmation workflow. |
| FUP-12 | Automatic actionable-inbox discovery | Missing | No native inbox scan, local customer/requester matching or discovery ledger. |
| FUP-13 | Automatic chat-request follow-up discovery | Missing | No bounded requester-validated chat scan. |
| FUP-14 | Automatic note-folder action-item scanning | Missing | Transcript extraction is explicit, not a periodic vault scanner. |
| FUP-15 | Automatic reply detection | Missing | Replied is a manual lifecycle state. |
| FUP-16 | Configurable generated call-note scaffold | Missing | Prompt additions do not provide a complete note-template editor and ingestion pipeline. |

## FDB: Product feedback

Independent-app source evidence: `apps/server/src/calls.ts`, `apps/web/src/components/TranscriptOutputs.tsx`.

UI evidence: [feedback](ui-evidence/screenshots/025-feedback.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| FDB-01 | Extract classified feedback with current source quotes | Full | Feature requests, pain points and bugs remain bound to the transcript/customer. |
| FDB-02 | Manual draft/review/link/resolution lifecycle | Full | Explicit state controls and source identity are visible. |
| FDB-03 | Saved issue-link editing and navigation | Partial | The backend accepts issue URLs and the view can open one; no dedicated URL editor is exposed in the current screen. |
| FDB-04 | Type-aware issue find/create actions | Missing | No feedback-specific search/create flow; generic issue API tools are separate. |
| FDB-05 | Automatic source-note feedback scan | Missing | No unattended vault scanner. |
| FDB-06 | Release matching and resolution checks | Missing | Release feeds do not automatically reconcile feedback items. |
| FDB-07 | Tentative cross-customer trend grouping | Missing | No distinct-customer trend view. |
| FDB-08 | Reject unsupported quotations instead of empty success | Full | Invalid evidence fails and does not become a completed extraction ledger entry. |

## REL: Release intelligence

Independent-app source evidence: `apps/server/src/releases.ts`, `apps/web/src/components/Releases.tsx`.

UI evidence: [release-radar](ui-evidence/screenshots/052-release-radar.png), [release-feed-editor](ui-evidence/screenshots/053-release-feed-editor.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| REL-01 | Release source refresh and deduplicated cache | Full | Explicit JSON Feed/RSS/Atom sources with stable source identities. |
| REL-02 | Search, stage classification and sortable/filterable table | Partial | Searchable cards include inferred stages; there is no equivalent sortable stage-filter table. |
| REL-03 | Persistent favorites | Full | Favorite/unfavorite and favorites-only view. |
| REL-04 | Batched cached model-generated value summaries | Missing | Displayed summaries are source excerpts, not generated value statements. |
| REL-05 | Metadata-derived ship confidence | Missing | No ship-date movement/confidence model. |
| REL-06 | Contact/owner metadata editing | Partial | Backend metadata fields exist, but the current UI exposes favorites rather than a complete owner/contact editor. |
| REL-07 | Verified public contact-channel discovery | Missing | No dedicated semantic channel discovery/ranking workflow. |
| REL-08 | Service ownership/dependency catalog discovery | Missing | Generic API definitions are not an implemented service-catalog enrichment workflow. |
| REL-09 | Automatic/bulk discovery queues and partial-source results | Missing | No equivalent per-release discovery admission/queue lifecycle. |
| REL-10 | Explicit clear/suppression of future discovery | Missing | No discovery suppression UI or ledger. |
| REL-11 | Periodic feed refresh and cache-clear controls | Partial | Manual refresh is available; native scheduled refresh/cache-clear UI is incomplete. |

## CAL: Work week and calendar actions

Independent-app source evidence: `apps/server/src/calendars.ts`, `apps/web/src/components/WorkWeek.tsx`.

UI evidence: [work-week](ui-evidence/screenshots/058-work-week.png), [calendar-connection](ui-evidence/screenshots/059-calendar-connection.png), [calendar-block-editor](ui-evidence/screenshots/060-calendar-block-editor.png), [calendar-confirmation](ui-evidence/screenshots/061-calendar-confirmation.png), [calendar-reconciliation](ui-evidence/screenshots/062-calendar-reconciliation.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| CAL-01 | Authenticated calendar event retrieval | Full | Per-user native calendar OAuth and bounded structured API reads. |
| CAL-02 | Week/date and IANA timezone selection | Full | Timezone-aware server queries and deterministic local date formatting. |
| CAL-03 | Cached week and event availability | Full | Private persisted events and explicit cached loading. |
| CAL-04 | Focus-gap suggestions | Full | Bounded deterministic weekday gaps; suggestions are not writes. |
| CAL-05 | Self-only block preview, conflict check and confirmation | Full | Persisted single-use preview, fresh conflicts, no invited third parties. |
| CAL-06 | Dispatch idempotency and uncertain-outcome reconciliation | Full | No automatic ambiguous-write retry; provider-verified manual reconciliation. |
| CAL-07 | Dedicated calendar-source fallback | Partial | Native calendars and generic MCP coexist; there is no equivalent dedicated alternate calendar source in Work Week. |
| CAL-08 | Interactive week grid and overlap lanes | Missing | Current events/suggestions are lists, not a draggable time grid. |
| CAL-09 | Local event corrections, drag/drop and deletion | Missing | No equivalent local-only calendar correction editor. |
| CAL-10 | Out-of-office/day-off classification | Missing | No dedicated day-off synthesis and workday classification. |
| CAL-11 | Automatic next-week analysis and completion acknowledgement | Missing | Week synchronization is explicit; generic schedules do not provide this complete workflow. |
| CAL-12 | Strict week-scope asynchronous reconciliation | Partial | Controls clear prior data, but full in-flight week/version reconciliation is not equivalent to the reference coordinator. |
| CAL-13 | Invitation response actions with confirmation | Missing | No dedicated accept/tentative/decline invitation workflow. |

## VLT: Note Vault and call preparation

Independent-app source evidence: `apps/server/src/vault.ts`, `apps/server/src/calls.ts`, `apps/web/src/components/NoteVault.tsx`.

UI evidence: [vault](ui-evidence/screenshots/028-vault.png), [vault-editor](ui-evidence/screenshots/029-vault-editor.png), [call-workspace](ui-evidence/screenshots/013-call-workspace.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| VLT-01 | Markdown knowledge storage, preview, edit and export | Full | Authorized server folder with typed saved document versions. |
| VLT-02 | Arbitrary local vault selection | Partial | The authorized server vault replaces a desktop-selected folder; no equivalent native folder picker. |
| VLT-03 | Explicit external-edit synchronization and conflict protection | Full | Saved content is preserved and conflicting files are not silently replaced. |
| VLT-04 | Automatic watcher/background scanning | Missing | Synchronization is manual. |
| VLT-05 | Processed-note archive workflow | Missing | No archive/rename management UI. |
| VLT-06 | Filename-based note discovery and automatic call attachment | Missing | No equivalent automatic customer/date note matcher. |
| VLT-07 | System/default/specialized note-editor launching | Missing | Preview/export does not launch a server file in a desktop editor. |
| VLT-08 | Generate a call-preparation briefing from saved customer/call evidence | Full | Saved account/CRM context, call history and selected transcript feed a tool-free briefing. |
| VLT-09 | Separate linked preparation document | Full | Generated Markdown is projected and attached separately from call notes. |
| VLT-10 | Automatic external-source preparation enrichment | Missing | Generic research tools are separate; the pre-call generation path uses supplied saved evidence without an external source-gathering pipeline. |
| VLT-11 | Proactive calendar-driven preparation | Missing | No lead-window coordinator automatically creates upcoming meeting briefings. |
| VLT-12 | Standalone document deletion/attachment management UI | Partial | Customer cascades and document bindings exist; vault-level delete/relink/archive controls are incomplete. |

## REF: Private reflections

Independent-app source evidence: `apps/server/src/career.ts`, `apps/web/src/components/Career.tsx`.

UI evidence: [career-reflections](ui-evidence/screenshots/036-career-reflections.png), [career-period](ui-evidence/screenshots/037-career-period.png), [career-question](ui-evidence/screenshots/038-career-question.png), [career-evidence](ui-evidence/screenshots/040-career-evidence.png), [career-evidence-editor](ui-evidence/screenshots/041-career-evidence-editor.png), [career-review](ui-evidence/screenshots/039-career-review.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| REF-01 | Saved review periods and reflection questions | Full | Private versioned records and a focused selected-question workspace. |
| REF-02 | Manual saved answers | Full | Explicit save with original period/question and evidence bindings. |
| REF-03 | Automatic answer saving, word counts and question navigation | Partial | Question selection exists; autosave, word counts and previous/next writing controls are absent. |
| REF-04 | Explicit evidence selection and private source library | Full | Manual private evidence can be selected and kept out of customer workflows. |
| REF-05 | Dedicated external evidence gathering and automatic ledger-document refresh | Missing | No equivalent native external search/import or mirrored-document refresh workflow. |
| REF-06 | Tool-free generated proposal with explicit apply/discard | Full | Generated text remains a private proposal until reviewed. |
| REF-07 | Refinement with original answer and stale-result guards | Partial | Draft context and version checks exist; no complete dedicated iterative refinement UI. |
| REF-08 | Work/career privacy separation | Full | Owner-scoped records and purpose-separated memory; general research excludes private career data. |
| REF-09 | Saved-answer-only reflection export | Partial | Private notebook export exists but includes broader record/proposal content, not only committed answers. |

## IMP: Impact ledger, goals and weekly output

Independent-app source evidence: `apps/server/src/career.ts`, `apps/web/src/components/Career.tsx`.

UI evidence: [career-impact](ui-evidence/screenshots/042-career-impact.png), [career-impact-editor](ui-evidence/screenshots/043-career-impact-editor.png), [career-goals](ui-evidence/screenshots/044-career-goals.png), [career-goal-editor](ui-evidence/screenshots/045-career-goal-editor.png), [career-contribution](ui-evidence/screenshots/046-career-contribution.png), [career-weekly](ui-evidence/screenshots/047-career-weekly.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| IMP-01 | Deduplicated impact capture and deletion tombstones | Full | Recorded-work capture does not repeatedly recreate deliberately removed sources. |
| IMP-02 | Selection from calls, feedback, events and completed follow-ups | Partial | Current automatic capture covers completed calls/tasks rather than the complete reference source set. |
| IMP-03 | Editable impact entries and evidence links | Full | Manual record editing and explicit evidence labels/URLs. |
| IMP-04 | Promotion goals and explicit progress contributions | Full | Target dates, manual overrides and linked/manual evidence contributions. |
| IMP-05 | Source-detachment and detailed attribution audit | Partial | Brag deletion detaches contributions; source-type breadth and detailed append-only attribution history are narrower. |
| IMP-06 | Mirrored Markdown ledger and external-write history recovery | Missing | No ledger-specific vault synchronization/version-history workflow. |
| IMP-07 | Five-to-eight cited completed-week impact bullets | Full | Private evidence IDs and completed Monday-Sunday UTC week are validated. |
| IMP-08 | Week-timezone options and external weekly evidence | Partial | Weekly generation is UTC and private-ledger-only, not the full calendar/chat evidence coordinator. |
| IMP-09 | Automatic weekly catch-up, retries and vault artifacts | Missing | No equivalent scheduled multi-week catch-up/output-path coordinator. |

## RFI: Questionnaires and evidence-backed answers

Independent-app source evidence: `apps/server/src/rfi.ts`, `apps/server/src/document-parser.ts`, `apps/web/src/components/RfiWorkspace.tsx`.

UI evidence: [rfi](ui-evidence/screenshots/030-rfi.png), [rfi-workspace-editor](ui-evidence/screenshots/031-rfi-workspace-editor.png), [rfi-question-editor](ui-evidence/screenshots/032-rfi-question-editor.png), [rfi-evidence-editor](ui-evidence/screenshots/033-rfi-evidence-editor.png), [rfi-import](ui-evidence/screenshots/034-rfi-import.png), [rfi-review](ui-evidence/screenshots/035-rfi-review.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| RFI-01 | Customer/shared RFI workspaces and questions | Full | Versioned documents/questions with explicit customer or shared scope. |
| RFI-02 | Questionnaire and evidence file parsing | Full | CSV/XLSX/text/Markdown/PDF/DOCX with explicit limits and isolated parsing. |
| RFI-03 | Explicit evidence selection and cited proposal generation | Full | Bound source passages and exact quotations are required. |
| RFI-04 | Human review/apply and stale-answer protection | Full | Unaccepted proposals do not overwrite newer saved answers. |
| RFI-05 | Scope reassignment and source/question management | Partial | Creation and document deletion exist; complete reassignment and per-source/question management UI is absent. |
| RFI-06 | Historical reviewed-answer memory reuse during generation | Missing | Reviewed answers are stored/searchable, but RFI generation uses selected source passages rather than a historical memory-injection path. |
| RFI-07 | Formula-safe CSV and Markdown export | Full | Reviewed document export and protected spreadsheet output. |
| RFI-08 | Customer deletion preserves source scope | Full | Customer-linked questionnaire data is deleted rather than silently made global. |

## MEM: Persistent memory

Independent-app source evidence: `apps/server/src/memory.ts`, `apps/web/src/components/Memory.tsx`, `apps/web/src/components/AiCustomization.tsx`.

UI evidence: [memory-work](ui-evidence/screenshots/048-memory-work.png), [memory-career](ui-evidence/screenshots/051-memory-career.png), [memory-editor](ui-evidence/screenshots/049-memory-editor.png), [memory-forget](ui-evidence/screenshots/050-memory-forget.png), [ai-customization](ui-evidence/screenshots/081-ai-customization.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| MEM-01 | Persistent purpose/customer-separated memory | Full | Owner/private work and career scopes with explicit customer binding. |
| MEM-02 | Committed-source capture breadth | Partial | Accounts, completed calls/tasks, opportunities, reviewed follow-ups/feedback, reviewed RFI answers and career answers/impact are covered. Event and completed-chat capture is absent. |
| MEM-03 | Retention, expiry and pinning | Partial | Purpose-level configurable retention and pins exist; per-type policies/caps differ. |
| MEM-04 | Explicit fact/preference management | Full | Manual add/edit, purpose selection, search and pin controls. |
| MEM-05 | Source suppression after forgetting | Full | Forgetting is distinct from deleting the source and prevents ordinary recapture. |
| MEM-06 | Source update/delete reconciliation | Full | Scoped source identities, committed update times and deletion cleanup. |
| MEM-07 | Customer-aware bounded recall | Full | Customer data does not become unrestricted global drafting context. |
| MEM-08 | Learned writing preferences and inherited exclusions | Missing | No equivalent refinement-derived preference learning/suppression precedence model. |
| MEM-09 | Automatic career intent recognition in general Chat | Missing | General Chat routes to Career rather than automatically opening private career evidence. |
| MEM-10 | Legacy profile/history memory administration | Missing | No automated legacy-profile importer or legacy-purpose management. |
| MEM-11 | Automatic memory injection across drafting workflows | Missing | General research recalls memory; call preparation, follow-up/feedback extraction, RFI and career drafting do not use an equivalent automatic memory-recall path. |

## CHAT: Research chat and model controls

Independent-app source evidence: `apps/server/src/harness.ts`, `apps/server/src/research.ts`, `apps/server/src/providers.ts`, `apps/web/src/components/Assistant.tsx`.

UI evidence: [chat](ui-evidence/screenshots/066-chat.png), [server-tasks](ui-evidence/screenshots/069-server-tasks.png), [providers](ui-evidence/screenshots/085-providers.png), [provider-openai](ui-evidence/screenshots/086-provider-openai.png), [provider-anthropic](ui-evidence/screenshots/087-provider-anthropic.png), [provider-gemini](ui-evidence/screenshots/088-provider-gemini.png), [provider-compatible](ui-evidence/screenshots/089-provider-compatible.png), [model-list](ui-evidence/screenshots/090-model-list.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| CHAT-01 | Account/shared-workspace research conversation | Full | Private durable threads and selected work context. |
| CHAT-02 | Relevant-source planning across configured integrations | Partial | Search/describe/execute catalogs and source selection exist; default all-enabled routing is not the same selective source planner. |
| CHAT-03 | Links to dedicated feature workspaces | Full | Real app destinations preserve customer scope. |
| CHAT-04 | Product-help knowledge and exact settings/bug-report cards | Missing | No independent app-help repository retrieval or structured support-card generator. |
| CHAT-05 | Generic safe database schema/relationship inspection | Missing | Typed local feature tools replace generic physical-table discovery and pagination. |
| CHAT-06 | Strict read-only general research mode | Partial | External effects require exact approval, but permitted writing tools can be used; this is an intentional authority-model difference. |
| CHAT-07 | Separate automatically selected career chat purpose | Missing | No career-intent conversation mode. |
| CHAT-08 | Model and reasoning selection in the composer | Partial | Provider choice is in Chat; reasoning/output choices live on provider settings rather than full per-turn capability-aware controls. |
| CHAT-09 | Restored conversation history and bounded replay | Full | Server-owned threads, owner scope and bounded recent context replace browser-local retention. |
| CHAT-10 | Markdown, links and saved draft output | Full | Inert Markdown/GFM rendering and real feature links. |
| CHAT-11 | Per-message copy controls | Missing | Draft copy/export is available; per-message copy-on-hover is not. |
| CHAT-12 | Progress, cancellation and configurable run budgets | Full | Durable tasks, exact approvals, explicit time/step/tool limits and cancellation. |
| CHAT-13 | Portable workflow-skill bundles | Missing | No independently packaged prompt/plugin distribution system. |

## EVT: Events and analytics

Independent-app source evidence: `apps/server/src/events.ts`, `apps/web/src/components/EventsAnalytics.tsx`.

UI evidence: [events](ui-evidence/screenshots/063-events.png), [event-editor](ui-evidence/screenshots/064-event-editor.png), [analytics](ui-evidence/screenshots/065-analytics.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| EVT-01 | Field event/site-visit CRUD and customer associations | Full | Typed event categories, dates, attendees, notes and outcomes. |
| EVT-02 | Impact/sentiment dimensions and event-specific filters | Partial | Notes/outcomes exist; dedicated sentiment/impact dimensions and full category filtering are narrower. |
| EVT-03 | Period/customer reporting scope | Full | Date/period and customer inputs drive recorded-work metrics. |
| EVT-04 | Recorded call, event, follow-up and pipeline metrics | Full | Metrics preserve source coverage and do not combine currencies. |
| EVT-05 | Complete reference chart set | Partial | Monthly calls, currency pipeline and lifecycle summaries exist, not the complete topic/territory/competitor/source chart suite. |
| EVT-06 | RAG indicators, period deltas and generated insight narrative | Missing | No equivalent delta/scoring narrative engine. |
| EVT-07 | Cross-chart click-through filtering | Missing | No linked dashboard chart interactions. |
| EVT-08 | Export computed analytics snapshot | Full | A JSON report records its scope and coverage. |

## REM: Personal reminders and scheduling

Independent-app source evidence: `apps/server/src/reminders.ts`, `apps/web/src/components/Reminders.tsx`.

UI evidence: [reminders](ui-evidence/screenshots/054-reminders.png), [reminder-editor](ui-evidence/screenshots/055-reminder-editor.png), [schedules](ui-evidence/screenshots/056-schedules.png), [schedule-editor](ui-evidence/screenshots/057-schedule-editor.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| REM-01 | Separate private prioritized work queue | Full | Distinct from customer follow-ups and shared next steps. |
| REM-02 | Due dates, complete/dismiss/reopen and snooze | Full | Persisted manual lifecycle and urgency. |
| REM-03 | Explicit ordering inside priority buckets | Full | Server-owned move actions and stable positions. |
| REM-04 | Deletion/source tombstones | Full | Source identities remain suppressed after ordinary deletion. |
| REM-05 | Automatic message-source reminder discovery | Missing | No dedicated bounded chat/mailbox scan or grounding/copy-detection implementation. |
| REM-06 | Automatic issue/PR work discovery | Missing | Native issue tools do not populate the reminder queue automatically. |
| REM-07 | Reviewable source suggestions with partial-source diagnostics | Missing | No equivalent discovery proposal/coordinator UI. |
| REM-08 | Bulk completed/reset operations | Missing | Individual lifecycle controls are present, not the complete bulk-reset workflow. |
| REM-09 | Configurable application heartbeat timeline | Partial | Persisted interval schedules and operational counts replace the visual heartbeat-order/start-delay system. |
| REM-10 | Missed-run admission recovery and deduplication | Full | Server schedules coalesce missed intervals and use persisted admission identities. |

## OPS: Desktop, data protection and operations

Independent-app source evidence: `apps/desktop/src/main.ts`, `apps/server/src/auth.ts`, `apps/server/src/cryptography.ts`, `apps/server/src/errors.ts`, `apps/server/src/jobs.ts`.

UI evidence: [sign-in](ui-evidence/screenshots/001-sign-in.png), [sign-in-error](ui-evidence/screenshots/002-sign-in-error.png), [operations](ui-evidence/screenshots/082-operations.png), [server-tasks](ui-evidence/screenshots/069-server-tasks.png), [core-export](ui-evidence/screenshots/100-core-export.png).

| ID | Reference capability | Status | Implementation and material difference |
| --- | --- | --- | --- |
| OPS-01 | Sandboxed renderer and privileged-service boundary | Full | Thin browser shell with no Node/preload business-data access; server owns privileged work. |
| OPS-02 | Stable actionable error codes | Full | Source-safe typed errors and request correlation IDs. |
| OPS-03 | Runtime/log diagnostics and support actions | Partial | Safe health/version/task-count JSON exists; rotating log download, runtime-rich support cards and a notification center are incomplete. |
| OPS-04 | Encrypted saved integration credentials | Full | Server-owned context-bound encryption; credential values are not returned. |
| OPS-05 | Whole business-database encryption at rest | Missing | The application does not encrypt PostgreSQL as a whole; encrypted storage/backups are an operator responsibility. |
| OPS-06 | Local passphrase change, hint and single-use recovery kit | Missing | Server login/SSO is a different access model, not an equivalent local encrypted-profile recovery kit. |
| OPS-07 | Automatic lock on OS lock/suspend | Missing | Session expiry/sign-out does not reproduce local OS lock-triggered data-key custody. |
| OPS-08 | Tray, close-to-tray and launch-at-login preferences | Missing | The thin client has no equivalent tray/login-item settings. |
| OPS-09 | Unattended work without an open client | Full | Backend-owned jobs and schedules continue independently of the desktop window. |
| OPS-10 | Recovery/offline startup mode | Missing | A safe server-unavailable retry page is not a full offline/recovery workflow. |
| OPS-11 | Whole-state encrypted backup and restore UI | Missing | Core JSON export excludes dedicated tables; full backup/restore is operational PostgreSQL/vault/key work. |
| OPS-12 | Safer in-app updates and signed installer lifecycle | Missing | Development packaging exists; automatic updates/signing/notarization are not configured. |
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
| E02 | Multi-user invitation/password and registered SSO access | [sign-in](ui-evidence/screenshots/001-sign-in.png), [invitations](ui-evidence/screenshots/083-invitations.png), [invitation-acceptance](ui-evidence/screenshots/101-invitation-acceptance.png) | `apps/server/src/auth.ts` |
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
| [follow-up-evidence](ui-evidence/screenshots/023-follow-up-evidence.png) | followups | Verbatim transcript grounding and source identity |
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

## Reproduce the evidence

```sh
npm run build
OFE_CAPTURE_UI_GALLERY=1 npm run test:browser -- tests/browser/ui-gallery.spec.ts --workers=1
node scripts/build-coverage-report.mjs
```

The capture refuses live external source requests, creates disposable local fixtures and never opens a real user profile. Configure the existing local PostgreSQL test setup first. Normal regression runs skip the opt-in gallery; they do not depend on documentation capture. The report builder checks row totals, source/evidence references, PNG dimensions, PDF text and archive contents.
