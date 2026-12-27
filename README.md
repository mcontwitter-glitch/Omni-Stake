# OmniStake

Standalone, multi-tenant NFT staking platform for **Solana and EVM** (SolSuite-style), with a live **Founder UI Studio** so every project gets its own branded staking page.

```
omnistake/
├── contracts-evm/        Foundry: MultiCollectionStaking.sol (one singleton, any founder opens a pool in 1 tx)
│   ├── src/MultiCollectionStaking.sol
│   ├── test/MultiCollectionStaking.t.sol   (35 tests incl. fuzz)
│   └── script/Deploy.s.sol                 (treasury = 0xca89…a475)
├── contracts-solana/     Anchor 0.31: nft_staking program (FreezeDelegate non-custodial or Vault)
│   └── programs/nft_staking/src/{lib.rs, math.rs, metadata.rs}
├── worker/               Cloudflare Worker API (KV + in-memory fallback, wallet-signature auth)
├── shared/schema.ts      Project / theme schema, 5 presets, chains, seeds (used by worker + web)
├── web/                  Vanilla TypeScript + Vite + CSS (no React)
│   ├── src/portal.ts     Branded staking page (#/s/:slug)
│   ├── src/studio.ts     Founder Studio (#/admin, #/admin/:slug)
│   ├── src/home.ts       Directory (#/)
│   ├── src/wallets.ts    Wallet Standard (Solflare/Backpack/…) + EIP-6963 discovery, no vendor SDKs
│   └── scripts/verify.mjs  Playwright checks + screenshots → ../preview/
└── scripts/              setup-evm-libs.sh, verify-all.sh
```

## Contracts

### EVM — `MultiCollectionStaking`
* ERC-721 → ERC-20 rewards, accrued **per second** with a per-pool accumulator (emission changes are never retroactive).
* Per-token **multipliers** in bps (default 10000 = 1.0x, max 100000 = 10x); batch-set for 1:1s / rare traits.
* `batchStake`, `batchUnstake`, `claimRewards`, `pendingRewards`, `stakedTokensOf`.
* Flat **fee per NFT, capped per tx** (`quoteFee(n) = min(n·feePerNftWei, maxFeePerTxWei)`), sent to `platformTreasury`; overpayment refunded; hard ceiling 0.01/NFT.
* Founder controls: `fundRewards` (anyone can top up), `setDailyEmission`, `setTokenMultipliers`, `setLockup`, `setPaused`, `withdrawUnusedRewards`, `transferPoolAdmin`.
* Safety: ReentrancyGuard, SafeERC20, balance-delta funding, underfunded claims carry over (`unclaimed`) instead of being lost, direct safe-transfers rejected, **`emergencyUnstake`** always available (fee-free; forfeits rewards; lockup lifted when paused or vault empty).

### Solana — `nft_staking` (Anchor 0.31)
* `initialize_platform` / `update_platform` — treasury, `fee_per_nft_lamports`, `max_fee_per_tx_lamports`.
* `create_pool` — verified collection **or** verified creator, SPL reward vault PDA, `daily_emission_per_nft`, `lockup_seconds`, `staking_mode` = `FreezeDelegate` (non-custodial: SPL approve + Metaplex freeze/thaw via delegate PDA) or `Vault` (pool-owned ATA).
* `fund_rewards`, `set_pool_config`, `set_rarity_multiplier` (PDA per mint), `withdraw_unused_rewards`.
* `stake_nft`, `claim_rewards`, `unstake_nft`, `emergency_unstake`.
* Fee cap across a batched tx is enforced with **instruction-sysvar introspection** (each fee-bearing ix pays only its marginal share of `min(n·fee, cap)`).
* Metaplex metadata parsed in-program (no mpl crate). Program ID (local keypair, not deployed): `3jaWvkLtXrtUwXaAHUafKbJ4iBrjDKEFPAqHgu8vuagH`.

## Run locally
```bash
./scripts/setup-evm-libs.sh                   # first time (OZ v5.0.2 + forge-std into contracts-evm/lib)
(cd worker && npm i) && (cd web && npm i)
./scripts/verify-all.sh                       # forge test, cargo test, build-sbf, worker tests, web build, Playwright

cd web && npm run dev                         # http://localhost:4177
cd worker && npm run dev                      # http://localhost:8788 (DEV_MODE, in-memory KV)
VITE_API_BASE=http://localhost:8788 npm run dev   # web talking to the local API
```

## API
| Method | Path | Notes |
|---|---|---|
| GET | `/api/projects?chain=solana\|evm\|<chainId>` | list |
| GET | `/api/projects/:slug` | full config + theme |
| POST | `/api/projects` | create (signed) |
| PUT | `/api/projects/:slug` | update (owner/admin) |
| PUT | `/api/projects/:slug/theme` | theme only (owner/admin) |

Auth headers: `X-Wallet-Chain` (evm\|solana), `X-Wallet-Address`, `X-Wallet-Timestamp` (±10 min), `X-Wallet-Signature` over `authMessage(action, slug, timestamp)` — EIP-191 (viem) or ed25519 (WebCrypto). `DEV_MODE=true` skips signatures for local preview only.

## Deploy (only after go-ahead)
1. **Testnet first.** EVM: `forge script script/Deploy.s.sol --rpc-url <testnet> --account <keystore> --broadcast` (Curtis / BSC testnet / Sepolia / Base Sepolia / Arb Sepolia). Solana: `solana config set -ud && anchor deploy` (or `solana program deploy target/deploy/nft_staking.so`), then `initialize_platform`.
2. **Worker:** `npx wrangler kv namespace create STAKING_KV` → paste id into `wrangler.toml` → `npx wrangler deploy`.
3. **Web:** `VITE_API_BASE=https://<worker>.workers.dev npm run build` → publish `web/dist` to Cloudflare Pages or GitHub Pages (Pages requires a public repo on the current GitHub plan).
4. Mainnet only after testnet sign-off and an external audit.

## Theme options (Founder Studio)
- **Background modes:** solid · gradient (2/3 stops, angle) · aurora mesh (3 glows + intensity) · cyber grid (color/opacity/size) · dot matrix (color/spacing/opacity) · image (URL, cover/contain/repeat, blur, overlay tint + opacity), plus a noise/film-grain overlay.
- **Hero:** tint color, overlay opacity, height.
- **Surfaces:** bg, surface, elevated, border, surface opacity, glass blur, card style, radius.
- **Buttons:** primary/secondary bg+text, danger, style (solid/gradient/outline), live WCAG contrast check.
- **Typography & accents:** heading, text, muted, reward, badge bg/text, pill bg/text, font.
- **Tools:** 9 presets, randomize palette, reset to preset, JSON import/export, custom CSS.
All new fields are optional. Older themes fill in defaults from their base palette (`resolveTheme`).

## Click-to-edit preview (Founder Studio)
- The live preview opens in **Edit** mode. Every editable part shows a pencil icon, and hovering outlines it and shows its name. Switch to **Interact** to stake or claim inside the preview.
- Clicking a section selects it, highlights it and opens its controls in the sidebar (switches tab, expands the group, scrolls to the field and focuses it). Sections: hero, logo, name, tagline, social links, status pills, stats cards, wallet bar, rewards panel, buttons, NFT cards, multiplier badges, page background (click empty space), footer.
- Name, tagline and section labels can be edited right on the preview (Enter saves, Esc cancels).
- Logo editor: upload from the device (resized to ≤256px and compressed to WebP in the browser, under 100k chars; the worker accepts up to 150k), paste an https URL, set fallback letters (up to 3) and shape (rounded, circle, square), remove the image or hide the logo.
- Optional `project.labels` (stat card labels, rewards heading, claim/stake/unstake buttons, connect heading, footer note) are validated by the worker (known keys only, 40 chars max, no markup). Missing labels use the defaults. Pencils and click-to-edit appear only in the Studio, never on the public `#/s/:slug` page.

## GitHub Pages (static demo)
Live: https://mcontwitter-glitch.github.io/Omni-Stake/. Pages serves the `gh-pages` branch, which holds only the built `web/dist` and `.nojekyll`.
- Runs in demo/local mode with no API. The directory, the demo portals (`#/s/cyber-ronin`, `#/s/apex-mechs`) and Founder Studio all work, and Studio saves go to the browser's localStorage. Real wallets can connect, but on-chain staking needs deployed contracts.
- To update after pushing to main, run `scripts/deploy-pages.sh`. It builds `web/`, commits the output to `gh-pages` as mcontwitter-glitch, and pushes without force.
