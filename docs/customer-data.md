# Customer catalogs and portable data

The adopting company's context, products/services, plans/pricing and managed
call topics live in **Settings > Company context, topics and offerings**, not in
customer accounts. See [company configuration](company-configuration.md).
Customer interests remain independent account data.

Customer statuses can have configurable names and a neutral lifecycle meaning
in **Settings > Customer catalogs > Status**. The meaning drives rollover and
reporting; changing it updates linked customers. A referenced status cannot be
deleted until its account references are removed.

Competitor categories independently record **Named competitors**, **None**,
**Unknown** or **Withheld**. Named choices must belong to that category. None
does not imply unknown, and withholding one category does not hide another.
Aliases and optional tiers belong to the configurable competitor catalog.
The customer view automatically checks bounded saved notes/transcripts for exact
competitor names/aliases. It presents verbatim excerpts for explicit selection,
keeps shared-alias ambiguity visible and revalidates source/catalog/customer
state before applying. Substring/fuzzy identity guesses are not used.

After a fiscal year is configured, workspace loading coalesces missed rollover
into the current fiscal year, using that calendar's start month. Active accounts
carry forward without losing history; won/lost accounts do not. Recorded calls
are assigned to their matching year, half and quarter. No organization calendar
is seeded or guessed before the user configures one.

## CSV import

**Accounts > Import customers from CSV** reads a header and lets you map name,
industry, website, notes, status, aliases, email domains, revenue and currency.
Uploads use the existing bounded parser: at most 8 MB and 1,000 customer rows.
Revenue requires its observed currency; there is no estimated monetary default.

Every row needs an explicit create, merge or skip decision. Exact names and
aliases produce candidate accounts; ambiguous candidates are never silently
chosen. Duplicates require a separate explicit acknowledgment. Choose either
**Fill empty fields only** or **Replace explicitly mapped fields**; unmapped
fields and linked records are preserved.

Private previews survive navigation for 30 minutes. A workspace revision change,
expired preview or repeat application is rejected. Rebuild a fresh preview
instead of overwriting newer data. Application is transactional.

## Exports

Customer CSV is formula-safe, including whitespace-prefixed spreadsheet formula
text. The workbook contains real **Customers**, **Calls**, **Opportunities** and
**Next steps** worksheets, with source IDs, original currencies and saved values.
Text is stored as text, never interpreted as formulas. Workbook columns use a
consistent Arial font and a frozen header.

Interactive exports are limited to 8 MB of workspace data. They are user-requested
business-data exports, not encrypted whole-state backups: private credentials,
Career records, dedicated-domain history and operator recovery keys are excluded.
