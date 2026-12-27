#!/usr/bin/env bash
# Fetch pinned Foundry dependencies into contracts-evm/lib (kept out of git).
set -euo pipefail
cd "$(dirname "$0")/../contracts-evm"
mkdir -p lib
[ -d lib/openzeppelin-contracts ] || git clone --depth 1 --branch v5.0.2 https://github.com/OpenZeppelin/openzeppelin-contracts lib/openzeppelin-contracts
[ -d lib/forge-std ] || git clone --depth 1 https://github.com/foundry-rs/forge-std lib/forge-std
echo "EVM libs ready."
