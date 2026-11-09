# Native profile protection, locking and offline recovery

The thin native client can protect an explicit local read-only copy of saved
work. This is separate from server authentication, PostgreSQL encryption,
operator backup/restore and user-managed Markdown folders. No server key,
provider credential, login cookie or pending action enters the offline profile.

## Passphrase and recovery kit

In native Settings, open **Native profile protection and offline recovery**.
Create a passphrase of at least 12 characters, confirm it and choose an optional
non-secret hint. Save the private recovery kit when shown. It is returned only
for that operation and is never written to logs or sent over HTTP/model APIs.
The hint is intentionally visible before unlocking; put no secret or sensitive
personal/customer detail in it.

Changing the passphrase requires the current passphrase and original profile
version. It preserves encrypted saved data and rotates the recovery kit.
Recovery uses the active original profile's kit to set a new passphrase/hint
and generate a new kit. The previous kit is rejected by the newly committed
active version. Concurrent/stale changes cannot overwrite the current version.
Old archived profile copies still retain their old passphrase/kit; this is not
hardware-backed or trusted-operator rollback prevention.

Losing both passphrase and recovery kit leaves that encrypted local copy
unreadable. The authoritative server records are independent and are not
deleted or reset. Do not send a kit/passphrase to support or a model.

## Actual encrypted snapshot

Choose a customer or authorized core workspace scope and up to 20 exact
committed Vault documents, then confirm **Save exact encrypted offline
snapshot**. Acquisition is a dedicated pure read endpoint, not ordinary
state-load scheduling: no queued task, provider or outbound action starts.

The 8 MB maximum contains committed authorized accounts, opportunities, calls,
next steps, saved drafts, the current owner's conversations and exactly selected
saved Vault documents. Dedicated Career ledgers/evidence, RFI libraries,
credentials, sessions, provider/source configuration, pending jobs and automatic
authority are excluded. Selected documents/customer scope must all still exist;
oversized or changed scope fails without silent truncation/substitution.

The original server/user/workspace and profile identity are authenticated
encryption context. Each profile has a random 32-byte data key. Separate
scrypt-derived passphrase/recovery wrapping keys use random salts and fixed
memory-hard parameters; payloads use AES-256-GCM with fresh nonces and
context-bound authentication. Profile files are private, bounded and
atomically replaced only after original version/content checks.

## OS lock and offline startup

Manual native lock, OS screen-lock and suspend events discard the active data
key, invalidate pending key admissions, revoke native file handles, clear local
app-session cookies and replace remote content with bundled protected recovery.
A derivation finishing after the lock cannot reactivate a key. Key/buffer
clearing is best effort, not a forensic guarantee about OS swap or JavaScript
heap copies; device/disk protection remains necessary.

Screen-lock signals follow Electron's platform support (macOS/Windows); suspend
and manual lock remain available on other supported native platforms. A
Linux desktop screen-lock integration is not assumed. Tests simulate the real
native event handler in a hidden disposable app, never lock the actual desktop.

The server and already authorized jobs continue independently. Closing to a
configured tray is hiding the client, not signing out; use its lock action or OS
lock/suspend for local key disposal.

An existing protected profile starts locked, even after an offline restart.
When the server is unavailable, the bundled `ofe-client://recovery/` page can
unlock or recover the original profile and inspect the actual saved data
read-only. Search/pagination does not truncate the underlying saved copy. Text
is inert, with no executable Markdown/HTML, network fetch, model, queued write
or synchronization from this recovery page. It exposes a distinct fixed
recovery bridge, not the online native file bridge.

Reconnecting requires the exact configured original server origin. Alternatively
open a clean server sign-in without decrypting local data. Current server
authentication/membership applies again online; revocation cannot erase a
previously authorized encrypted local export. A cached fact is last-known data,
not current source or membership proof. Corrupt/moved/linked storage remains an
explicit recovery error; no empty successful profile replaces it.

## Tray and launch-at-login

**Native tray, startup and logging** stores versioned device preferences. A working
tray/menu-bar entry can show the app, lock the local profile or quit. Close-to-tray
requires an actual tray instance and never hides an unreachable window during
quit or failed tray creation. One native process owns a profile at a time.

Login-item changes require explicit confirmation and a packaged installed
macOS/Windows app. Development clients/unsupported platforms never edit login
items. Only the current app executable and fixed original-server/profile
arguments are registered, never a renderer command. The OS result is read back;
failed verification rolls back, and unverifiable rollback is reported as an
uncertain outcome instead of a checkbox success.

The same confirmed preferences configure native log location, byte cap and
inactive retention. Logging settings take effect on the next launch, never by
changing a signed app bundle or abandoning an open writer. See the exact
[logging defaults, overrides and failure policy](operations-diagnostics.md).

## Reproducible evidence

The isolated native journey captures an actual encrypted snapshot, changes its
passphrase, handles a simulated native OS-lock signal, stops the fixture server,
restarts the client offline and recovers the original data with a rotating kit.
Tests contain only synthetic records and fresh profiles. OS login/tray adapters
are tested synthetically; no actual login item or user's existing desktop is
changed.

For the combined report, run these at one committed/built application snapshot:

```sh
OFE_CAPTURE_UI_GALLERY=1 npm run test:browser -- tests/browser/ui-gallery.spec.ts --workers=1
OFE_CAPTURE_NATIVE_GALLERY=1 npm run test:desktop -- tests/desktop/native-files.spec.ts
OFE_CAPTURE_NATIVE_CUSTODY=1 npm run test:desktop -- tests/desktop/custody.spec.ts
node scripts/build-coverage-report.mjs
```

Capture asserts blank passphrase fields and hidden/cleared recovery-kit values.
No kit is included in screenshots. Synthetic evidence is not a certification of
another OS, real tenant, installed editor, disk encryption or signed installer.
