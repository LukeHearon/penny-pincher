#!/usr/bin/env bash
# Cut a release: check, bump the version, tag, and push the tag. GitHub Actions then builds
# a draft release. With a notes file, the draft is created here with those notes, and the
# build uploads its files into it. Without one, the draft gets a short download note.
#
# Usage: scripts/release.sh <x.y.z> [notes.md]
# Run from the main branch with a clean working tree.

set -euo pipefail

version="${1:-}"
notes="${2:-}"
if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Usage: scripts/release.sh <x.y.z> [notes.md]" >&2
  exit 1
fi

if ! gh auth status >/dev/null 2>&1; then
  echo "Creating the draft release needs the GitHub CLI, logged in (gh auth login)." >&2
  exit 1
fi

if [[ -n "$notes" ]]; then
  if [[ ! -s "$notes" ]]; then
    echo "Release notes file '$notes' is missing or empty." >&2
    exit 1
  fi
  # Absolute, because the script changes directory below.
  notes="$(cd "$(dirname "$notes")" && pwd)/$(basename "$notes")"
fi

cd "$(git rev-parse --show-toplevel)"

if [[ "$(git branch --show-current)" != "main" ]]; then
  echo "Run this from the main branch." >&2
  exit 1
fi
if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
  echo "The working tree has uncommitted changes." >&2
  exit 1
fi
if git rev-parse "v$version" >/dev/null 2>&1; then
  echo "Tag v$version already exists." >&2
  exit 1
fi

echo "== Running checks"
npm run check

echo "== Bumping version to $version"
# Updates package.json and package-lock.json, commits, and tags. The Tauri version follows package.json.
npm version "$version"
# Keep the Rust crate in step with the app version.
perl -pi -e 's/^version = ".*"/version = "'"$version"'"/ if $. <= 5' src-tauri/Cargo.toml
(cd src-tauri && cargo update --workspace --offline 2>/dev/null || true)
if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
  git add src-tauri/Cargo.toml src-tauri/Cargo.lock
  git commit --amend --no-edit
  git tag -f "v$version"
fi
git push origin main --follow-tags

echo "== Creating the draft release"
# tauri-action reuses a draft with this tag. The title matches the workflow's.
if [[ -n "$notes" ]]; then
  body=(--notes-file "$notes")
else
  body=(--notes "Download PennyPincher-macOS.zip (Mac) or PennyPincher-Windows.exe (Windows). Installed copies update themselves.")
fi
gh release create "v$version" --draft --verify-tag --title "Penny Pincher v$version" "${body[@]}" ||
  echo "Could not create the draft. Add the notes on GitHub once the build has made it." >&2

echo "Done. When the Release jobs pass: gh release edit v$version --draft=false"
