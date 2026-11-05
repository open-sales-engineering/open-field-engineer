# Release intelligence and metadata discovery

Release Radar uses a searchable, stage-filtered sortable table with favorites.
Owner/contact/notes and recorded planned dates are editable with optimistic
versions. Ship-date movement lowers confidence; a planned date is not a verified
shipping commitment, and missing dates remain unknown.

Select up to 20 releases and choose a model to draft cached business-value
statements. Every requested release needs its own exact source quote. Invalid,
incomplete or stale batches fail without partial draft application. Source
changes invalidate cached value drafts; generated statements stay labeled for
review.

Feed configuration supports a private native refresh schedule. It continues
without an open client and requires no model/MCP. Changed feed targets block
old results; cancellation/leases guard scheduled cache updates.

## Contact and service-catalog sources

Create an owner-private source profile in **Source discovery**, select the
release and map the actual reviewed read operation. Bind a search argument to
`releaseTitle` to derive it from the saved release, not model text.

Public contact discovery requires an observed positive public marker, or an
observed non-private channel classification. Direct-message/private-channel
markers, copied framing, credential-bearing URLs and direct-message permalinks
are rejected. HTTPS and read-only annotations alone do not prove public scope.
Results are ranked by observed release terms; ranking is not authority or proof.

Service-catalog discovery requires observed owner/dependency fields. Sources
remain private proposals until explicit application; applying adds source
identity/read-time evidence to shared release metadata. Changed release/config
versions block stale results. Stable unchanged metadata does not recreate a
review queue; meaningful changed observations can be reviewed again.

**Queue selected contact/catalog discovery** creates coalesced owner-private
one-shot schedules for configured source profiles. Each source needs fresh
exact API-first/MCP approval; API failures never retry through MCP. Missing
profiles and partial admission failures are surfaced separately. Review task/
schedule errors rather than interpreting them as empty evidence.

**Clear / suppress discovery** removes discovered owner/contact/dependencies
and prevents future source admission. Suppression survives ordinary feed cache
clearing by stable feed identity. Re-enabling is explicit. Cache clearing removes
cached releases/value drafts, not the feed configuration.

Synthetic fixtures exercise these source policies and lifecycles. They do not
certify live Slack/service-catalog permissions or external tenant availability.
