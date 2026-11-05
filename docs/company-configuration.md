# Company context, call topics and commercial knowledge

Use **Settings > Company context, topics and offerings** to describe the company
adopting the workbench. This is your company's product/service catalog, not a
customer account, CRM opportunity or record of what a customer has bought.
No source-code, environment-variable or prompt edits are needed.

## Set up the workspace

Owners and admins manage this configuration. Members and viewers can read it;
non-viewer members can use configured topics when recording calls. Customer
catalogs such as territories and fiscal periods retain their existing permissions.

1. Select the intended **Workspace**.
2. Choose **Edit company context** and save the company name, description and
   positioning. This does not rename the workspace or change login identity.
3. Add the company's **Call topics**.
4. Choose **Add offering** for each product or service. Record its description,
   capabilities and documentation links.
5. Add plans to each offering, including their features, limits, commercial
   terms and optional add-ons.

New workspaces start empty. Missing company information, prices, limits and
allowances remain unspecified; no employer, currency or commercial default is
invented. Saving documentation links never fetches their contents.

## Plans and pricing

Choose a model independently for each plan or add-on:

| Model | What to record |
| --- | --- |
| License only | Fixed subscription/base fee or a charge per licensed unit, such as a seat |
| Metered consumption only | One or more named usage meters and their measurement units |
| Hybrid | The license/base charge and usage meters as separate components |
| Unspecified / custom terms | Commercial notes without pretending a model or amount is known |

Each charge has an explicit **Unknown**, **Custom / negotiated amount** or
**Known amount** status. Known prices require their exact decimal amount and
three-letter currency. Each component has its own billing period; leave it
blank when unspecified. Different currencies and periods are never combined.

Usage meters record a unit, rate, included allowance and a separate overage
price. A blank allowance is unknown, not zero or unlimited. Included plan limits
also distinguish an unknown quantity from an explicitly unlimited entitlement.
Mark **Custom / negotiated plan** when its arrangement needs individual review.

These are fictional examples for a fictional company:

| Offering / plan | License component | Consumption component |
| --- | --- | --- |
| Sample Workbench / Team | EUR 25 per seat per month | None configured |
| Sample API / Usage | None configured | EUR 0.0001 per request per month, 1,000 requests included; overage price unknown |
| Sample Platform / Combined | EUR 100 fixed base fee per month | A separately negotiated request rate; amount and allowance unknown |

An optional **Guided setup** add-on can have negotiated pricing independently
of the base plan. An explicitly known zero charge remains zero; it does not
make the whole offering free.

The app stores exact decimal rates with up to 15 whole and 12 fractional
digits. It does not calculate invoices, tax, discounts, quotes, currency
conversions or customer-specific contractual commitments. Complex arrangements
can be described in pricing notes without inventing an executable billing rule.

## Call topic history

Topic administration supports adding, editing, moving up/down, retiring and
restoring topics. Move controls work with the keyboard. Retirement replaces
destructive deletion so historical identities remain available.

New call forms and reviewed calendar imports select an active configured topic
or **No topic**. Title-based calendar suggestions are hints only; import requires
an explicit current selection. A renamed or retired option cannot be assigned
from an out-of-date review.

Configured calls retain a stable topic ID and the label recorded at assignment.
Renaming, ordering and retirement do not rewrite calls or their timestamps.
An unrelated call edit keeps its recorded topic, even after retirement.
Selecting a different topic deliberately changes the classification.

Existing text-only call topics remain legacy values. Matching names do not
automatically merge them with configured topics. Customer-account interests
remain separate account data.

The engagement list and reporting scope include configured, retired, legacy
and unclassified filters. Charts group configured calls by stable ID and show
the current topic name, with retired topics labeled. Call details keep the
original label. Legacy values and genuinely unclassified calls remain distinct,
including a legacy topic literally named "Unclassified".

## Assisted workflows and conflicts

Work Chat, shared research, playbooks, call preparation and follow-up drafting
receive active company offerings and plans as separately labeled reference
knowledge. They do not establish that a customer bought a product or requested
an action. Unknown/negotiated prices stay unknown, and configured links are not
automatically acquired evidence.

Private Career, CFP research and writing-style analysis do not receive company
records automatically. Transcript/note extraction still needs exact selected
source quotes. Company knowledge cannot substitute for a customer request,
RFI citation, external-read approval or permission to send a message.

Each new generated result depends on the configuration version it used. A
change during generation blocks stale publication; changing configuration
before applying a dependent writing proposal requires a new draft. Discarding
an old proposal is still allowed. Previously completed outputs remain historical.

Concurrent administrator edits produce a conflict rather than overwriting
another save. A failed save keeps the open form's input. Retain the edits you
need, cancel the stale editor, choose **Reload configuration**, then reapply them
against the current saved version.

## Limits, storage and API

Configuration is server-owned PostgreSQL data with workspace RLS, optimistic
versions and revisioned app snapshots. The catalog supports up to 50 offerings,
50 plans per offering, 50 features/capabilities per list, 30 limits per plan,
20 add-ons per plan, 20 meters per pricing component and 20 documentation links
per offering. The complete configuration is limited to 64 KiB of UTF-8 JSON.
Active model context has a separate 48,000-byte budget. Oversized content fails
explicitly; commercial terms are not silently truncated. Archive unused plans
or offerings to exclude them from new assisted context.

`GET /api/v1/company-configuration` returns the versioned aggregate. `PUT` takes
the complete validated `configuration` plus its `expectedVersion` and returns
the core app state. Version zero represents a workspace with no saved aggregate.
Topic mutations use the existing catalog API; atomic ordering requires every
topic ID and its expected version. Reporting uses namespaced `topicKey` filters
for configured IDs, legacy labels and unclassified records; the legacy text
`topic` query remains compatible.

Company configuration is not added to customer exports or native offline
profiles. Those keep their existing scope and readable saved call labels.
Use authoritative server backups for configuration recovery. Rolling back its
schema migration removes the company-configuration aggregate, so back it up
before administrative rollback.
