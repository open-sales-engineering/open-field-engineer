#!/usr/bin/env bash
set -euo pipefail
export GIT_PAGER=cat GH_PAGER=cat PAGER=cat
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
if [[ $# -eq 0 || "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  cat <<'HELP'
Usage: script/release.sh [--prepare|--recover] [--dry-run] <version>

Accepts strict SemVer with one optional v prefix.
  --prepare   Stage versions, restore/audit dependencies, check, build, test and
              isolate-verify native packages. Keep outputs, never publish/install.
  --recover   Restore only unchanged owned version files from the exact journal.
  --dry-run   Read-only preview. No build, edit, fetch, commit, PR, merge or tag.

An unqualified version explicitly requests the full remote release lifecycle:
focused ready version-bump PR, exact-head green CI (or confirmed no CI and no
required checks), protected merge, tag of its actual merge SHA, release CI and
final byte verification. No admin bypass, force tag or repository-setting edit.
Requires a clean dedicated default-branch checkout, Git/gh/Node 26+, npm
dependencies, the isolated test database and configured production release CI.
Read docs/releases.md before an actual release. Authoring/testing is not consent
to release. This command never replaces the user's installed app or opens a GUI.
HELP
  exit 0
fi
if [[ ! -d "$ROOT/node_modules/tsx" ]]; then
  printf '%s\n' 'Release tooling is missing. Run npm ci in the repository first.' >&2
  exit 2
fi
exec node --import tsx "$ROOT/scripts/release.ts" "$@"
