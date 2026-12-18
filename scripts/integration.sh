#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
cli="${ARGUS_TEST_CODEX:-codex}"
if ! command -v "$cli" >/dev/null; then
  echo "These integration tests need the Codex CLI. Set ARGUS_TEST_CODEX to its path." >&2
  exit 1
fi
if [[ -z "${ARGUS_PIPE:-}" ]]; then
  cargo build --locked --manifest-path modules/argus-ssh/rust/Cargo.toml --example pipe
  export ARGUS_PIPE="${CARGO_TARGET_DIR:-modules/argus-ssh/rust/target}/debug/examples/pipe"
fi
[[ -x "$ARGUS_PIPE" ]] || { echo "Missing SSH test transport at $ARGUS_PIPE" >&2; exit 1; }
if [[ "${1:-}" == "host" ]]; then
  exec ./node_modules/.bin/tsx tests/demo.ts
fi
exec ./node_modules/.bin/tsx --test --test-concurrency=1 tests/integration/*.test.ts
