# Native local files and editors

The desktop client can select a local Markdown folder, inspect chosen files,
review imports, mirror a saved server document, launch its system default
application/editor and relink a moved transcript attachment. PostgreSQL,
business workflows and the authoritative server Vault remain server-owned.
Choosing a client folder never changes a server filesystem root.

## Note Vault

Open **Native local Markdown folder and editor** in Note Vault:

1. Choose a dedicated local folder or one Markdown file through the native picker.
2. Select a file from the metadata-only inventory and inspect its exact text.
3. Explicitly confirm sharing and choose a new server document or a
   version-guarded replacement of the currently displayed document/customer.

The default import creates a new document. File names never infer customers,
call identity or permission to share private material. Text is re-read before
import; a changed file needs inspection and confirmation again. Existing server
versions and external server-file edits retain the ordinary Vault conflict rules.

**Export selected server document to local folder** copies the current saved
version. An identical existing file is reused. Different local content is never
overwritten: explicitly choose the keep-both option to create a distinct
`server-vN-hash.md` copy. Creation is exclusive and uses an atomic local link;
unsupported storage reports an error instead of using an overwriting fallback.
A source/session change after creation reports the unlinked local copy plainly.

Open the selected copy in its system default editor, VS Code or an existing
containing Obsidian vault. Specialized choices use only their documented fixed
open-file URI formats, not executables, commands, content or callbacks.
No application is installed or registered automatically; missing handlers fail
explicitly. External edits are not
silently uploaded, watched or substituted into shared evidence. Re-read,
inspect and explicitly import the reviewed version. A matching moved/reselected
file can be associated with the exact current saved document without changing
server text.

## Calls

Open **Native call documents and attachment relinking** in a call workspace.
Choose a local call-document folder, then mirror/open its current notes or
preparation document. The original call/customer/document versions are checked;
existing local edits require Note Vault's separate keep-both/review workflow.

Choose a UTF-8 transcript through the native picker, inspect it and explicitly
confirm customer-shared attachment. The upload uses the original call update
stamp and content hash, preserving normal duplicate-content protection.
If the file later moves, choose the new location and relink only when its
content matches the current selected saved transcript. This local association
does not rewrite the original uploaded/native source provenance.

An edited local attachment is not opened as if it were the saved transcript.
It must be inspected/imported or restored/relinked explicitly. A server save
followed by a failed local association is reported as a partial outcome.

## Native trust boundary

The preload exposes only typed named operations, not `ipcRenderer`, Node,
filesystem paths, commands or arbitrary server requests. Native main-frame
checks require the configured application origin and exact window/frame.
HTTPS SSO navigation remains possible, but those pages and subframes receive
no bridge and cannot invoke its privileged operations.

The main process independently reads the real cookie-authenticated session and
workspace memberships. Opaque handles bind the configured origin, actual user,
workspace and session; identity is rechecked after dialogs, reads and before
association/editor actions. Current server resources are retrieved through
their authorized HTTP endpoints and checked by version/hash. Sign-out,
workspace-session changes and closing the window revoke local handles.
Absolute paths remain in the native main process and are never uploaded.

Selections are deliberately ephemeral: select again after restarting/signing
out. Native permission verification currently needs the server online; it is
not an offline data-key or encrypted-profile recovery feature.

Folder inventory is bounded to 200 Markdown files, 2,000 visited entries and
eight directory levels. Hidden entries are not imported. Symbolic links, hard
links, replaced root anchors, nonregular files, invalid UTF-8 and binary nulls
are rejected. Files are bounded to 1 MB, 500,000 Markdown characters or 250,000
transcript characters; exceeding limits fails without truncation. Editor
launches use only the selected current file and a fixed OS opener, never a
renderer-provided executable or argument list.

Local copies remain user-managed files outside the server backup boundary.
Use suitable device/storage protection and back them up separately. Revoking a
server membership cannot erase a previously authorized local export.

## Reproducible evidence

The native journey uses a disposable database/profile, synthetic local files,
hidden non-focusable windows and mocked native dialogs/openers. It exercises
the real sandboxed preload, session checks, filesystem operations, HTTP
imports, conflict preservation and moved-attachment relinking without opening
an actual editor or controlling an existing desktop session.

After committing the application snapshot and building, capture both surfaces:

```sh
OFE_CAPTURE_UI_GALLERY=1 npm run test:browser -- tests/browser/ui-gallery.spec.ts --workers=1
OFE_CAPTURE_NATIVE_GALLERY=1 npm run test:desktop -- tests/desktop/native-files.spec.ts
node scripts/build-coverage-report.mjs
```

The native capture verifies the web gallery's code snapshot before appending
three real native-client views. It refuses live external requests and page
errors. Synthetic tests do not certify another OS, editor installation,
filesystem implementation or external tenant. Native URI formats follow the
[VS Code URL reference](https://code.visualstudio.com/docs/configure/command-line#_opening-vs-code-with-urls)
and [Obsidian URI reference](https://help.obsidian.md/uri).
