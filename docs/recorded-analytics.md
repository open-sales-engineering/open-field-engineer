# Recorded event dimensions and linked analytics

Field events can record impact and sentiment explicitly. Category, impact and
sentiment filters operate on saved records; absent dimensions remain unspecified
or unrecorded rather than inferred.

Analytics keeps currency totals separate and provides monthly calls plus topic,
territory, competitor and follow-up source charts. Their table controls are
keyboard-accessible click-through filters that recalculate the same reporting
scope. Source filters use observed transcript/mailbox/chat bindings, not guessed
source identities.

The reporting scope and engagement list also provide a call-topic selector.
Configured topics group by stable ID and display their current name, including
retired topics. Call details retain the original assigned label. Legacy text
topics and truly unclassified calls use distinct filter keys, so a rename does
not split configured history or change recorded counts. Manage the taxonomy in
[company configuration](company-configuration.md); names alone never establish
topic identity.

Date-window comparisons use an equal-length inclusive prior window. Without both
dates, no historical delta is inferred. The narrative is deterministic synthesis
of recorded counts, not a model claim about commercial impact.

RAG is explicitly a recorded customer risk-flag ratio: unknown with no customers,
green with no flags, amber above zero and red at or above 25%. This is not verified
customer health. Missing source coverage remains unknown; recorded opportunity
currencies are never combined.

JSON export includes scope, linked filters, chart counts, comparison windows,
indicators and the coverage statement.
