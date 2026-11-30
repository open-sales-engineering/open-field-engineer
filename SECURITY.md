# Security policy

## Supported code

Security fixes are considered for the **current default branch** and the
**latest published release, if any**. Older releases are not maintained security
lines. An unreleased package version does not establish a published release.

## Report privately

Email **security@mb-consulting.dev**, or use GitHub
[private vulnerability reporting](https://github.com/open-sales-engineering/open-field-engineer/security/advisories/new)
(**Security > Report a vulnerability**). Do not report vulnerabilities in issues,
ordinary PRs or public comments.

Include the affected version/commit and platform, impact and trust boundary,
minimal reproduction with synthetic data, and relevant safe error codes.
Do not send credentials, encryption/recovery keys, customer records, a real
database dump or a working profile. Ask privately before sending sensitive
diagnostic material.

Maintainers handle reports on a **best-effort** basis, with **no guaranteed
response time**. Agree disclosure timing privately; there is no fixed embargo.
Do not disclose exploit details before discussing coordination with maintainers.
No bounty, recognition program or response SLA is promised.

## Boundaries to preserve

Workspace identity/ownership, owner-private Career records and credentials,
server-owned cookie/OAuth authority, exact external-call approval and the
separate Linux root operator are intentional security boundaries.
Updates require independently approved TUF trust and applicable OS checks;
checksums from an untrusted download source are not authenticity.
See [architecture](docs/architecture.md), [privacy](docs/privacy.md) and
[native update trust](docs/native-signed-updates.md).
