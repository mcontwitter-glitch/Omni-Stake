#!/usr/bin/env bash
# Local-only verification: contracts, worker, web build + Playwright. Never deploys or broadcasts.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$HOME/.foundry/bin:$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"

echo "== EVM (forge test)"; (cd "$ROOT/contracts-evm" && forge test)
echo "== Solana (cargo test + build-sbf)"; (cd "$ROOT/contracts-solana" && cargo test -p nft_staking && cargo build-sbf)
echo "== Worker (tsc + tests)"; (cd "$ROOT/worker" && npx tsc --noEmit && npm test)
echo "== Web (build)"; (cd "$ROOT/web" && npm run build)
echo "== Web (Playwright)"
cd "$ROOT/web"
npx vite preview --port 4177 --strictPort --host 127.0.0.1 >/tmp/big-staking-preview.log 2>&1 &
PID=$!; trap 'kill $PID 2>/dev/null || true' EXIT
sleep 2
npm run verify
