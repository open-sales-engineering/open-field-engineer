# Workflows

The app starts without customer records, internal repositories or live
integration credentials. Configure your own providers and trusted integrations
in Settings. Business workspaces are shared; personal work remains private.

## Appearance and navigation

Use the pinned **Settings > Appearance** to toggle Dark mode on or off. The app
follows the OS until you make an explicit choice; **Use system appearance**
returns to that behavior. The preference is saved for this browser/desktop
profile and server origin, survives sign-in and reloads, and syncs across tabs.
If browser storage is unavailable, the selected appearance still applies to
the current window and the app reports that it could not be saved.

The sunflower identifies the app in its sidebar, startup/sign-in screens,
browser favicon and native desktop icons.

The sidebar keeps **Overview**, **Chat** and **Server tasks** at the top, with
**Settings**, your profile and **Sign out** at the bottom. Only the destination
list scrolls, so these controls remain reachable in shorter desktop windows.
Choose your workspace above the navigation.

Five keyboard-accessible collapsible sections organize the remaining work.
Customers contains Accounts, Pipeline, Engagements, Next steps, Follow-ups,
Drafts, Demos, Tickets and RFI/RFP. Product contains Product feedback and Release
Radar. My work contains private Reminders, Daily briefs, Work Week, Career and
Memory. Events contains Events & analytics and private CFP suggestions.
Knowledge contains the shared Note Vault and private Source discovery.
Private destinations have a lock marker and an accessible privacy description.
These markers do not replace server-side ownership checks.

Activate a section heading with Enter or Space to expand/collapse it; collapsed
links leave the Tab order. Groups start expanded and remember their collapsed
state on this browser/desktop profile. Personal destination labels, ordering,
groups and feature preferences still apply.

On phones, **Open navigation** opens a modal drawer. Escape or its close button
returns focus to the trigger; choosing a destination closes it and focuses the
page title. Workspace switching and Sign out remain available inside the drawer.

The page-header **Settings for this feature** control opens and focuses the
relevant settings section, below the sticky header.

**Working account** appears only on pages that use that context: Overview,
Chat, Accounts, Pipeline, Engagements, Demos, Tickets, Next steps and Drafts.
Other pages use their own scope controls or owner-private context. Filtered
views name the selected account and offer **Show all accounts**. Research locks
account changes until the run finishes or is cancelled, including when using
browser history. Page and working-account links survive reload, Back and Forward.
Signing in resumes the requested destination instead of resetting it to
Overview. Workspace admission and any required password change still run first.

Guided setup lives on Overview and can be dismissed or reopened from
**Settings > Role, features, navigation, shortcuts and setup**. Its first step
asks for your role (field, customer success, support or software engineer),
which [tailors labels and default navigation](personal-workspace.md#roles). Demo workspace entry is on
Overview, Settings and the empty Accounts page. An active demo always has a
compact, persistent fictional-data warning and explicit reset control.
Optional page explanations expand from their information disclosures; errors,
privacy markers and execution approvals remain explicit. Toasts float above
the page rather than moving its content.

## Company context, call topics and offerings

Owners/admins use **Settings > Company context, topics and offerings** to describe
the adopting company, manage call topics and maintain multiple products/services
and plans. This is separate from customer accounts and private AI customization.
License, consumption and hybrid pricing keep base fees, licensed units, usage
meters, allowances and overages distinct. Unknown or negotiated prices remain
unknown. See [company configuration](company-configuration.md).

Call topic pickers, engagement filters and reporting share the configured
taxonomy. Retirement prevents new assignments without rewriting historical
calls. Existing calls keep their recorded labels; text-only topics remain
separate legacy values.

Work Chat, call prep and follow-up drafting receive active configured offerings
as reference knowledge, not proof of a customer purchase or commitment. A
configuration change blocks stale generated results and dependent proposal
application. Private Career and CFP research do not receive company records.

## CFP suggestions

Open **Events > CFP suggestions**, enter the professional topics/background,
region and session formats you explicitly want considered, then select your
model and source integrations. Research uses tools declared read-only by trusted
servers, still requiring exact approval for every remote call. Server hints
are not a security guarantee; review tool identity and arguments.

The app does not automatically include customer records, CRM data, transcripts,
private Career evidence or persistent memory. Research always starts a new
private thread. Criteria/job history and generated CFP reports are owner-private,
including from workspace administrators.

Suggestions require a completed approved source read. Event names, CFP links,
quotes and any reported deadline text are checked against returned evidence;
invented links/quotes fail rather than becoming saved suggestions. The report
includes a coverage statement and proposed talk angles. Verify current
eligibility, deadlines and terms with the organizer: source-backed does not
mean independently verified, current or exhaustive.

Research continues on the server across navigation; pending approvals expire
normally. Saved private reports can be reviewed/exported in this workspace and
also appear in your Drafts. Nothing is submitted and no organizer is contacted.
A model provider plus suitable read-only research integration is required;
there is no model-only or unconfigured-web-search fallback.

## Chat and integrations

Native Slack/GitHub/Zendesk and custom JSON REST API connections coexist with
MCP. For explicitly paired equivalent operations, API is preferred; API-only
and MCP-only capabilities remain available. An API error never causes an MCP
retry. Review the actual transport/request at approval. See
[API setup and operation pairings](integrations.md).

The [connector directory](connector-directory.md) lists vendor-hosted MCP
servers for CRM, documents, mail, work tracking, design, finance, meetings,
observability and analytics. Any other compatible Streamable
HTTP MCP can be added, discovered and explicitly permitted. Tool selection is
searchable and supports allowing all supported tools. Only enabled connections
are available to research; each external call still requires exact approval.

Chat can work within a selected customer or the authorized
shared business workspace. It can inspect customer records, shared Markdown,
reviewed RFI answers, work memory and the current user's cached calendar.
Private Career records are not accessible to general research.

Use all enabled integrations or select a subset. The model can search a large
live tool catalog, inspect the real schema and request execution. Specific
requests can link back to dedicated Career, call, follow-up, RFI, calendar and
other feature screens. Links navigate; they do not claim a workflow was executed.

Tasks remain on the server after navigation, reload or desktop shutdown. Server
tasks shows progress, results, approvals, failures and cancellation. Interrupted
running tasks are not automatically replayed. Change budgets/instructions in
Settings; remote providers may charge for each request.

## Career

Create private review periods, reflection questions and evidence sources.
Select evidence and a model to generate a reflection proposal. Review/edit it
before applying; a pending proposal cannot replace a newer saved answer.

Capture recorded work into the private Brag ledger. Capture deduplicates source
records, and deletion leaves a suppression tombstone. Add promotion goals and
explicit evidence contributions or a manual progress override. Removing Brag
evidence detaches its contribution rather than pretending the source still exists.

Weekly impact uses private dated Brag evidence for a fully completed
Monday-Sunday UTC week. It requires five to eight source-referenced bullets.
The result is a draft, not proof of attribution or impact. Export private career
notes separately from ordinary workspace records.

## Customers and CRM

Manage customer lifecycle, aliases/domains, topics, risks, annual revenue,
currency, territory, account executive, competitors and partners. Settings
contains editable catalogs and fiscal years with year/half/quarter periods.
Optional active-account carry-forward preserves historical assignments.

An empty Accounts page offers one **Add account** action and CSV import, with
no empty search or fiscal-period filters. A new account starts with a name,
industry, website and goals; **More account details** reveals optional ownership,
revenue, catalog and competitive fields. Editing preserves all existing fields.

Populated accounts use a directory and an account dossier with labeled facts,
goals, risks and related work. Selecting a row sets the working account.
On phones, **All accounts** returns to the directory without clearing that scope.
**Import / export** contains CSV import and both export formats; pending import
reviews remain visible. **More account actions** contains demos, CRM enrichment
and the separated delete action. Deletion still requires confirmation.

CRM enrichment uses a selected, explicitly allowed MCP lookup tool and an
observed JSON-field mapping. Queries derive from saved account identity/name,
not arbitrary transcript or note text. Approve the tool call, then separately
review and choose an observed candidate. Revenue requires a numeric amount and
currency from structured source data. Stale proposals cannot overwrite later
account changes. Manual edits invalidate the verification timestamp.

The Pipeline screen records opportunities and currency-specific amounts.
Generic CRM enrichment currently reviews account-level fields; automated
opportunity synchronization and CRM account-team writes are not built in.

## Zendesk tickets

Open **Customers > Tickets** and select a **Working account**. In Settings,
add Zendesk API, a custom JSON REST definition, or your trusted Zendesk
**Streamable HTTP MCP** server. Review and explicitly allow a structured,
declared-read-only ticket lookup. Both connections can coexist; paired
equivalent operations prefer API. The app does not guess an MCP endpoint,
tool name, vendor tenant or authentication scheme.

Save that customer's source mapping: the API/MCP connection/operation, HTTPS Zendesk site
origin, numeric Zendesk organization ID, actual lookup argument name and its
number/text format. Search tools can instead receive a Zendesk query built
from an explicitly supplied exact organization name; the numeric ID is still
required to check every returned ticket. The site origin is used only to build
agent ticket links, not as an API endpoint.

Map the tool's real JSON ticket array and fields. Defaults match a `tickets`
array with `id`, `organization_id`, `subject`, `status`, `priority`,
`assignee_id` and `updated_at`; choose `results` or another array path when your
server wraps results differently. Paths are dot-separated, relative to each
ticket except the array path. Optional blank paths omit that field.
Structured MCP content or text containing JSON is supported; model summaries,
guessed values, duplicate IDs and tickets without the exact organization ID
are rejected.

**Fetch Zendesk tickets** starts a durable task without an AI model.
Review and approve its exact remote tool and arguments. Only the saved lookup
scope is used; additional JSON arguments cannot override its scope argument.
Source mapping, customer or connection changes block stale work. Denial,
failure or cancellation never replaces a good snapshot with an empty success.

Each snapshot contains **one explicitly approved integration response**, up to 500
tickets and 500 KB. It is not an exhaustive inventory: there is no automatic
pagination or archive discovery. Supply documented page/cursor/limit arguments
under **Response mapping and page arguments**, save, then fetch that page.
Saving a mapping clears its previous snapshot; a successful read replaces it
atomically. Search/status filters apply only to fetched tickets, not Zendesk.
Open a ticket ID to view it in the configured Zendesk site.

Mappings and snapshots are private to the fetching user, even though customer
records are shared. They survive navigation/reload and are not included in
general Chat evidence, automatic memory or core workspace exports. Chat can
link to this workspace. Clear a source to delete your local mapping/cache;
deleting the customer or MCP connection cascades its cached sources.
Historical private job/approval metadata remains in task history.
No ticket, comment, assignment or outbound message is written to Zendesk.
MCP annotations remain trust hints, not a guarantee against a dishonest server.

## Calls and Note Vault

Record a customer engagement with date, type, notes and optional meeting
metadata. Open its call workspace and add a transcript manually or as an
uploaded text source. Content is deduplicated and stays bound to its call and
customer; a transcribed call cannot be silently reassigned.

Calls can be draft, scheduled or completed. Existing calls without an explicit
state retain their recorded/completed behavior. Draft calls may have no date;
scheduled/completed calls require one. Draft/scheduled calls are not counted
as completed call activity or automatically captured as Career evidence/work
memory. Review the call state and date explicitly when completing a draft.

Note Vault stores Markdown under the authorized server workspace folder.
PostgreSQL holds the saved version. Add/edit, search, preview, export and
explicitly sync external Markdown edits. Traversal, hidden paths, symlinks,
oversized files and conflicting external writes are rejected. Deleting a
customer leaves path tombstones so later sync cannot recreate its notes as
global knowledge.

Generate call preparation from saved CRM/customer facts, call history, the
selected transcript and separately labeled company/product reference knowledge.
The briefing is projected to Markdown and linked to the
call. Cancellation or an attachment conflict may leave an explicitly reported,
unattached draft in Vault rather than silently losing generated work.

Vault synchronization is manual. Background filesystem watching, archive/rename
flows and automatic call/transcript discovery are not included.

## Demo

Open **Customers > Demo** for the manual registry. Record a demo name,
environment label, notes, optional reference URL and manually assigned
draft/ready/archived state. No environment provider, API, MCP, provisioning,
health check, deployment, calendar event or AI workflow is connected.
Reference links are stored only and open only when explicitly clicked.
Readiness is a user-entered label, not a verified environment state.

Every demo links to a customer and call. Choose an existing customer, or
enter its name. An exact normalized name match reuses the saved customer
without changing it. Otherwise a name-only **draft** customer is created,
with blank industry/website/notes and no fabricated revenue. Ambiguous
duplicate customer names require choosing an existing record explicitly.

An explicitly selected call is reused unchanged. If the customer has exactly
one call, it is reused; if there are several, choose the intended call.
Only when no call exists is an **undated draft demo call** created.
The demo and any missing references commit atomically; failed scope checks
leave no blank customer/call behind. Retrying the same create identifier/input
does not duplicate records.

Manage demos from the customer detail, engagement row or call workspace.
Demo rows link back to the real customer and call; call/customer filters,
search, manual state filters and paging remain scoped to this workspace.
Edits/deletes use version checks. Readers can inspect shared demo records
but cannot change them.

Deleting only a demo leaves its customer, call and external environments
untouched. A linked call cannot be deleted or moved to another customer
until its demos are reassigned or removed. Deleting a customer explicitly
cascades its registry records, but never changes external environments.
Demo records live in a dedicated server table and are excluded from the core
JSON export; include PostgreSQL in full backups.

## Transcript follow-ups and feedback

Follow-up extraction creates pending drafts with meaningful verbatim transcript
quotes and checklists. Review/edit the body, channel and due date; track
pending, sent and replied status and checklist completion. Marking sent records
your review/action; it does not send email or a message.

Feedback extraction creates quoted feature requests, pain points or bugs.
Review them, attach a real issue URL and track linked/resolved status.
Processed-source ledgers prevent repeated extraction from recreating items.
Fabricated quotations fail rather than producing a success-shaped empty result.

Dedicated mailbox/reply scanning, writing-style learning, email sending and
provider-specific transcript ingestion are not implemented. You may use a
trusted generic MCP for other actions with explicit per-call approval.

## Release Radar

Add your own JSON Feed, RSS or Atom source, then refresh it. Releases have stable
source identity, inferred GA/preview/deprecation/paused stage, favorites and
reviewed owner/contact/notes metadata. Refresh updates source content without
overwriting reviewed metadata. No company-specific feed or repository is seeded.
Feeds are bounded in size/page scope and do not follow redirects.

## Work Week and calendar actions

Connect Google and/or Outlook using operator-registered OAuth applications.
Choose an IANA timezone and seven-day window, then sync or load the cached week.
Events, tokens and action history are private to your user.

Focus suggestions are deterministic 45-minute weekday gaps between 09:00 and
17:00 in the selected timezone, including daylight-saving boundaries.
Suggestions do not create events.

Optional write permission allows self-only blocks without other attendees.
Preview exact title, UTC/local time and conflicts; confirm the single-use
preview to dispatch. The server checks connected calendars again, reserves
overlapping writes and uses a provider idempotency identifier. Recently completed
app writes have a two-minute reservation against visibility/race delays.

An uncertain provider result is recorded, not retried. Inspect the provider
calendar, then record the observed outcome in action history before attempting
another write. Recording that observation never creates an event.

## Reminders and scheduling

Private reminders have urgency, due dates, stable within-priority ordering,
snooze, completion, dismissal and deletion tombstones for source-linked items.
They are distinct from shared customer next steps and customer follow-ups.

Create a schedule from an already admitted safe workflow. Intervals range from
15 minutes to seven days. Pause/enable future admissions, run manually or delete
the schedule. Cancel already admitted jobs separately in Server tasks.
Missed intervals coalesce into one admission. Permissions and credentials are
rechecked; no external call or calendar write is automatically approved.

Scheduling is interval-based, not a cron/weekday/timezone rule editor. Generic
MCP results are not automatically scanned into reminders in this release.

## RFI / RFP

Create a customer-bound or general product workspace with questions, categories
and explicit knowledge sources. Import CSV/XLSX questionnaires, or
TXT/Markdown/PDF/DOCX text as questions or evidence. Spreadsheets require a
Question/Requirement header; optional Category and Answer columns are supported.
Imported answers remain drafts. Text question imports use one nonempty line or
paragraph per question; no automatic semantic questionnaire parser is implied.
Scanned PDFs need OCR before upload.

Select one question, explicit sources and a model. Generation retrieves bounded
source passages and produces a cited review proposal. Exact source quotations
are validated, unknowns must remain explicit, and applying rejects stale
question/document/source bindings. Export CSV or Markdown; CSV escapes formula
prefixes. Generated output is never a guarantee of product capability.

## Persistent memory and AI customization

Work memory indexes committed customer/call/opportunity/completed-task facts,
sent/replied follow-ups, reviewed feedback and reviewed RFI answers. Career
memory indexes saved reflection answers and Brag evidence. The index refreshes
when accessed; it does not capture pending proposals as facts.

Add explicit facts/preferences, pin them or forget and suppress their source.
Customer scope and work/career purpose remain separate. Retention is measured
from the source update, not every recall; unchanged expired content does not
immediately return. Deleting a source removes its source-backed memory.

Settings supports private workflow instructions, provider output/reasoning
controls, model-tier mappings, research budgets and retention. Tier-based API
requests resolve to your configured provider; an explicit provider takes
precedence. User instructions cannot broaden source/tool permissions.

## Events, analytics and operations

Record conferences, on-sites, workshops, executive briefings, webinars and other
field events, with customers, attendance, notes and actual outcomes.
Analytics uses recorded work, not product-usage tracking. Select dates or fiscal
periods; currencies remain separate. Coverage definitions accompany each report.

Browser and desktop clients share login and data. Settings can probe the server
and download non-sensitive diagnostic metadata. Core workspace export covers
core records only, not every dedicated module; use a protected database/files
backup for complete recovery. See [privacy](privacy.md).
