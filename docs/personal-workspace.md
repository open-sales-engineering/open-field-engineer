# Personal workspace controls

Settings indexes appearance, navigation, catalogs, model controls, integrations
and operations. Search matches section/control terminology; each feature has a
section-deep-linked Settings shortcut.

## Roles

Choose **Your role** in guided setup or **Settings > Role, features,
navigation, shortcuts and setup**. The role is owner-private, stored per
workspace with your other preferences and defaults to **Field engineer**.

| Role | Labels (account / opportunity / engagement / next step) | Hidden by default |
|---|---|---|
| Field engineer | Account / Opportunity / Engagement / Next step | Nothing |
| Customer engineer | Customer / Opportunity / Engagement / Next step | CFP suggestions |
| Forward deployed engineer | Customer / Project / Working session / Work item | Demos, RFI / RFP, CFP suggestions, Events & analytics |
| Customer success | Customer / Renewal / Touchpoint / Action item | Demos, RFI / RFP, CFP suggestions |
| Support engineer | Customer / Opportunity / Interaction / Action item | Pipeline, Demos, RFI / RFP, CFP suggestions, Events & analytics |
| Software engineer | Customer / Opportunity / Meeting / Work item | Pipeline, Demos, RFI / RFP, CFP suggestions, Events & analytics |
| Product | Customer / Opportunity / Conversation / Action item | Pipeline, Demos, Tickets, RFI / RFP, CFP suggestions, Events & analytics |

A role changes only presentation: navigation labels and descriptions, record
editor labels, the Overview metrics and suggested playbooks, the primary
account action and related-work shortcuts. Stored entity names, API routes,
exports, permissions, integrations and tool approvals never change. Support
engineers see **Support tickets**; customer success sees **Renewals** and
forward deployed engineers see **Projects** in place of **Pipeline**.

Roles carry no process. Stage names, engagement types and customer statuses
come from your workspace's own
[catalogs](customer-data.md#stages-and-engagement-types), and playbooks are
optional starting prompts, not a required sequence.

Explicit choices win over role defaults: a destination you show or hide stays
that way when you change role, and your own labels replace role labels.
**Show and hide destinations by role defaults** clears only individual
show/hide choices. Hidden destinations remain reachable through links and are
not an authorization boundary.

## Navigation, shortcuts and setup

Personal navigation supports group names/order and destination labels,
ordering, grouping and hiding. Overview, Chat and Settings remain accessible.
Changes are owner-private and versioned across clients. A stale editor must
reload before saving; it cannot overwrite setup progress or another client's
changes.

Keyboard shortcuts navigate to Accounts, Chat, Settings, notifications or the
product tour. They never approve tools or trigger external writes. Modified
combinations are normalized; duplicate modifiers/assignments and common
reserved browser/OS shortcuts are rejected. Inputs and open dialogs ignore
application shortcuts.

Guided setup reviews the server, your role, model configuration and optional sources.
It supports previous/next, skipping, persistence and resumption. The replayable
tour highlights real app targets, preserves focus-safe dialog navigation and
adds no sample customer records or external source calls.

The separate **Create demo workspace** control explicitly creates an owner-private
fictional dataset. It is not part of automatic onboarding or the tour. Reopening
preserves edits; resetting requires confirmation and affects only demo data.
See [demo workspaces](demo-workspaces.md).

The persistent notification center groups repeated actionable errors, including
server task failures after navigation/disconnection. Read/dismiss/restore
controls retain history. The private JSON history export includes the most
recent 200 groups. Toast countdown is configurable; zero keeps the notice
visible until dismissed. Credentials and source response bodies are not logged
as notifications.

These controls do not change permissions, model authority or customer/Career
scope. Dashboard widget/layout customization remains outside this work.
