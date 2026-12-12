#!/usr/bin/env bash
# Rust check for the Mac: fmt, clippy and tests of the Tauri crate in src-tauri/.
# Usage: bash scripts/rust-manual-check.sh   (or ./scripts/rust-manual-check.sh)
#
# Why it exists: the Rust parts of the 2.0.1 journal bar (config.rs, doubletap.rs, quick.rs, lib.rs, indicator.rs) were
# written where the Tauri crate does not compile (gdk-3.0 missing). Run this once on the Mac; see
# docs/JOURNAL_BAR_TESTPROTOKOLL.md (section "Rust check on the Mac").
# The file permissions should be 755 (chmod 755 scripts/rust-manual-check.sh); git stores the executable bit.
#
# Prints OK or ERROR for every step, a summary at the end, exit code 1 when a step failed.

set -u

cd "$(dirname "$0")/../src-tauri" || { echo "ERROR: cannot enter src-tauri/"; exit 1; }

failed=0
summary=""

step() {
  local name="$1"
  shift
  echo "== $name: $*"
  if "$@"; then
    echo "OK: $name"
    summary="$summary
  OK      $name"
  else
    echo "ERROR: $name"
    summary="$summary
  ERROR   $name"
    failed=1
  fi
  echo
}

step "cargo fmt --check" cargo fmt --check
step "cargo clippy" cargo clippy --all-targets -- -D warnings
step "cargo test" cargo test

echo "Summary:$summary"
if [ "$failed" -ne 0 ]; then
  echo "At least one step failed."
  exit 1
fi
echo "All steps passed."
