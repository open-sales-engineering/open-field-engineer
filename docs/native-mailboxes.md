# Native mailbox discovery and reviewed drafts

Source discovery supports separately authorized Gmail and Microsoft Outlook
mailboxes. Register the server OAuth client and
`${OFE_PUBLIC_URL}/api/v1/mailboxes/oauth/callback` with the provider. The existing
`OFE_GOOGLE_CLIENT_*` and `OFE_MICROSOFT_CLIENT_*` settings supply the registered
server applications. No mailbox, personal address or tenant is preconfigured.

Mailbox authorization uses state, PKCE, a session/browser-bound one-use callback,
encrypted server-side tokens, guarded refresh and authorization generations.
Calendar and mailbox tokens/scopes are separate. Read-only is the default.
Optional Gmail compose or Microsoft `Mail.ReadWrite` scope enables explicit
draft creation, not sending. The app has no native send operation or generic
tool access to these tokens.

## Bounded original source discovery

Add a native mailbox in Source discovery and sign in as its actual owner.
Manual scans and explicitly enabled automatic schedules use deterministic,
self-only inbox APIs under that OAuth grant. This does not grant blanket
model/MCP/API tool authority or relax exact tool-call approvals.

Choose a 1-14 day lookback, 1-50 message budget and automatic interval of at least
15 minutes. A native page limit, MIME/text budget or per-message source failure
is explicit partial coverage with private durable diagnostics. These are bounded
recent-inbox scans, not certification of complete mailbox coverage.

Admission requires the actual native mailbox identity, an original observed
sender, explicit self recipient and a current exact saved customer email domain.
A conservative request/question detector operates on newly authored text.
Forwarded, quote-only and automated material is excluded; attachments are never
downloaded. RFC address parsing, bounded MIME traversal and inert HTML-to-text
conversion are used. Parsing limits fail rather than treating truncated text as
full evidence.

Optionally include original same-business-domain internal requests for private
reminders, or owner-private return-brief excerpts. Public email domains are never
treated as an internal organization. Such private/internal triage is not promoted
into customer follow-ups or general drafting context.

Review an observed customer choice before importing a pending follow-up; this
does not invent a call/transcript or compose an answer. Alternatively create a
private reminder or deliberately ignore the source. Stable source identities
and tombstones prevent ordinary scans from recreating reviewed/ignored records.
Credentials, raw native source cache and triage remain private to their owner.

## Unsent mailbox drafts and reply evidence

First Review / update and save the pending email follow-up as yourself. Expand
the native-draft controls, choose your separately authorized mailbox, and enter
explicit customer-domain recipients, subject and full body. Review the immutable
preview; its ten-minute confirmation is single-use.

The server rechecks the native owner, authorization generation, reviewed source,
customer domains and versions before dispatch. A fresh native read must prove
the exact owned unsent draft and reconciliation marker before success. The
follow-up remains **Pending**, never automatically Sent. Duplicate/uncertain
effects block another copy. Reconciliation reads native draft evidence only;
missing/ambiguous results do not authorize resending.

Reply detection is separately opt-in. After the owner manually records Sent,
only a later original customer message in the same native thread, from an
explicit recorded requester/recipient and addressed to the native owner, can
record Replied. Already processed messages, automated responses, quoted copies
and other senders do not change status. A thread continuation is not proof that
every checklist task or customer question was resolved.

Disconnect removes saved native tokens, pending cache and outstanding sign-in
state, increments authorization generation and pauses source schedules. It does
not revoke the external provider grant; use the provider's account settings for
that. Imported, explicitly reviewed work remains a saved record.

All automated checks use disposable synthetic provider transports and data.
They do not certify live Google/Microsoft tenant permissions, app verification
or production OAuth approval.
