import { CHAINS, chainType, type Project } from "../../shared/schema.ts";
import * as demo from "./demo.ts";
import { StakingClient } from "./evm.ts";
import { applyTheme, bannerCss, logoSrc } from "./theme.ts";
import { fmt, h, short, toast } from "./util.ts";
import { demoWallet, evmOptions, onWalletsChanged, solanaOptions, startDiscovery, type ConnectedWallet } from "./wallets.ts";

interface UiState {
  wallet: ConnectedWallet | null;
  tab: "wallet" | "staked";
  selected: Set<string>;
  busy: boolean;
  live?: { client: StakingClient; owned: string[]; staked: string[]; pending: number };
}

const ui = new Map<string, UiState>();
function uiFor(slug: string): UiState {
  let s = ui.get(slug);
  if (!s) {
    s = { wallet: null, tab: "staked", selected: new Set(), busy: false };
    ui.set(slug, s);
  }
  return s;
}

export interface PortalHandle {
  update(p: Project): void;
  destroy(): void;
  root: HTMLElement;
}

export interface PortalOptions {
  preview?: boolean; // studio preview: auto-connect the demo wallet
}

const ICON_X = "M18.9 2H22l-7.6 8.7L23 22h-6.8l-5.3-6.9L4.8 22H1.7l8.1-9.3L1 2h7l4.8 6.3L18.9 2Zm-1.2 18h1.9L7.4 3.9H5.4L17.7 20Z";

export function mountPortal(host: HTMLElement, initial: Project, opts: PortalOptions = {}): PortalHandle {
  startDiscovery();
  let p = initial;
  const root = h("div", { class: "sp-root" });
  const page = h("div", { class: "sp-page" });
  root.appendChild(page);
  host.replaceChildren(root);
  const st = () => uiFor(p.slug);
  if (opts.preview && !st().wallet) st().wallet = demoWallet(chainType(p.chain));

  const isDemo = () => st().wallet?.kind === "demo";
  const sym = () => p.rewardToken.symbol || "TOKEN";

  function isLive(): boolean {
    const w = st().wallet;
    return !!w && w.kind === "evm" && !!p.stakingContract && !!p.poolId && !p.demo;
  }

  async function refreshLive() {
    const w = st().wallet;
    if (!w?.evm || !isLive()) return;
    const client = new StakingClient(w.evm, p.stakingContract!, BigInt(p.poolId!), w.address);
    try {
      await client.ensureChain(p.chain);
      const [owned, staked] = await Promise.all([client.ownedTokens(p.collectionAddress), client.stakedTokens()]);
      const pend = await client.pending(staked);
      st().live = {
        client,
        owned: owned.map(String),
        staked: staked.map(String),
        pending: Number(pend) / 10 ** p.rewardToken.decimals,
      };
    } catch (e) {
      toast("Could not read pool: " + (e as Error).message, "err");
    }
    render();
  }

  // ---------------------------------------------------------------- sections

  function hero() {
    const t = p.theme;
    const ch = CHAINS[p.chain];
    const banner = bannerCss(t);
    const socials = Object.entries(p.socials).filter(([, v]) => !!v && /^https?:\/\//.test(v as string));
    return h(
      "header",
      { class: "sp-hero", style: banner ? { "--sp-banner": banner } : undefined },
      h("div", { class: "sp-hero-overlay" }),
      h(
        "div",
        { class: "sp-hero-inner" },
        h("img", { class: "sp-logo", src: logoSrc(p.name, t), alt: p.name + " logo", width: 88, height: 88 }),
        h(
          "div",
          { class: "sp-hero-text" },
          h(
            "div",
            { class: "sp-badges" },
            h("span", { class: "sp-badge sp-chain", style: { "--chain": ch.color } }, h("i", { class: "dot" }), ch.name),
            h("span", { class: "sp-badge" }, p.stakingMode === "freeze" ? "Non-Custodial Freeze" : "Vault Staking"),
            p.lockupDays ? h("span", { class: "sp-badge" }, p.lockupDays + "d lockup") : h("span", { class: "sp-badge" }, "No lockup"),
            p.demo ? h("span", { class: "sp-badge sp-badge-demo" }, "Preview pool") : null,
          ),
          h("h1", { class: "sp-title" }, p.name || "Untitled Project"),
          p.tagline ? h("p", { class: "sp-tagline" }, p.tagline) : null,
          socials.length
            ? h(
                "div",
                { class: "sp-socials" },
                socials.map(([k, v]) =>
                  h(
                    "a",
                    { class: "sp-social", href: v as string, target: "_blank", rel: "noopener noreferrer", "aria-label": k },
                    k === "x" ? svgIcon(ICON_X) : null,
                    k === "x" ? null : k[0].toUpperCase() + k.slice(1),
                  ),
                ),
              )
            : null,
        ),
      ),
    );
  }

  function stats() {
    const s = demo.demoState(p);
    const staked = p.stats.staked + (isDemo() ? s.staked.size : 0);
    const pct = p.stats.supply ? Math.min(100, (staked / p.stats.supply) * 100) : 0;
    const card = (label: string, value: string, sub: string, extra?: Node) =>
      h("div", { class: "sp-card sp-stat" }, h("div", { class: "sp-stat-label" }, label), h("div", { class: "sp-stat-value" }, value), h("div", { class: "sp-stat-sub" }, sub), extra);
    return h(
      "section",
      { class: "sp-stats" },
      card("Daily Rate", fmt(p.dailyEmission, 4) + " " + sym(), "per 1.0x NFT / day"),
      card("Lockup", p.lockupDays ? p.lockupDays + " days" : "None", p.lockupDays ? "unstake after lock" : "unstake anytime"),
      card("Staked", fmt(staked, 0) + (p.stats.supply ? " / " + fmt(p.stats.supply, 0) : ""), pct.toFixed(1) + "% of supply", h("div", { class: "sp-bar" }, h("i", { style: { width: pct + "%" } }))),
      card("Reward Pool", fmt(p.stats.rewardPool) + " " + sym(), "funded & claimable"),
    );
  }

  function walletBar() {
    const w = st().wallet;
    const ct = chainType(p.chain);
    if (w) {
      return h(
        "section",
        { class: "sp-card sp-wallet" },
        h(
          "div",
          { class: "sp-wallet-id" },
          w.icon ? h("img", { src: w.icon, alt: "", width: 28, height: 28 }) : h("span", { class: "sp-avatar" }, w.name[0]),
          h("div", null, h("strong", null, w.name), h("div", { class: "sp-muted mono" }, short(w.address, 5))),
        ),
        w.kind !== "demo" && !isLive()
          ? h(
              "p",
              { class: "sp-note" },
              ct === "solana"
                ? "Connected. On-chain Solana staking activates once this pool's program is deployed — switch to Demo Wallet to try the full flow."
                : "Connected. This pool's staking contract isn't live yet — switch to Demo Wallet to try the full flow.",
            )
          : null,
        h(
          "div",
          { class: "sp-wallet-actions" },
          w.kind !== "demo" ? h("button", { class: "sp-btn sp-btn-ghost", onclick: () => connect(demoWallet(ct)) }, "Use Demo Wallet") : null,
          h(
            "button",
            {
              class: "sp-btn sp-btn-ghost",
              onclick: async () => {
                await w.disconnect();
                st().wallet = null;
                st().live = undefined;
                render();
              },
            },
            "Disconnect",
          ),
        ),
      );
    }
    const options = ct === "solana" ? solanaOptions() : evmOptions();
    return h(
      "section",
      { class: "sp-card sp-wallet sp-wallet-empty" },
      h("div", null, h("strong", null, "Connect your wallet"), h("div", { class: "sp-muted" }, ct === "solana" ? "Solflare, Backpack or any Wallet Standard wallet" : "Any EIP-6963 / injected EVM wallet")),
      h(
        "div",
        { class: "sp-wallet-actions" },
        options.map((o) =>
          o.installUrl
            ? h("a", { class: "sp-btn sp-btn-ghost", href: o.installUrl, target: "_blank", rel: "noopener noreferrer" }, "Get " + o.name)
            : h(
                "button",
                {
                  class: "sp-btn",
                  onclick: async () => {
                    try {
                      connect(await o.connect());
                    } catch (e) {
                      toast((e as Error).message || "Connection rejected", "err");
                    }
                  },
                },
                o.icon ? h("img", { src: o.icon, alt: "", width: 18, height: 18 }) : null,
                o.name,
              ),
        ),
        h("button", { class: "sp-btn sp-btn-demo", "data-testid": "demo-wallet", onclick: () => connect(demoWallet(ct)) }, "Demo Wallet"),
      ),
    );
  }

  function connect(w: ConnectedWallet) {
    st().wallet = w;
    st().selected.clear();
    st().live = undefined;
    toast("Connected " + w.name);
    render();
    if (isLive()) void refreshLive();
  }

  function rewards() {
    const w = st().wallet;
    if (!w) return null;
    const s = demo.demoState(p);
    const sel = st().selected.size;
    const fee = demo.feeFor(p, Math.max(1, sel));
    const live = st().live;
    return h(
      "section",
      { class: "sp-card sp-rewards" },
      h(
        "div",
        { class: "sp-rewards-main" },
        h("div", { class: "sp-stat-label" }, "Pending rewards"),
        h("div", { class: "sp-pending" }, h("span", { "data-pending": "total" }, (live ? live.pending : demo.totalPending(p, s)).toFixed(6)), " ", h("small", null, sym())),
        h(
          "div",
          { class: "sp-muted" },
          isDemo()
            ? "Earning " + fmt(demo.dailyYield(p, s), 4) + " " + sym() + "/day · claimed " + fmt(s.claimed, 4) + " " + sym()
            : live
              ? live.staked.length + " staked on-chain"
              : "—",
        ),
      ),
      h(
        "div",
        { class: "sp-rewards-side" },
        h("button", { class: "sp-btn sp-btn-primary", "data-testid": "claim", disabled: st().busy, onclick: doClaim }, "Claim Rewards"),
        isDemo()
          ? h(
              "button",
              {
                class: "sp-btn sp-btn-ghost",
                title: "Demo time machine",
                "data-testid": "ff",
                onclick: () => {
                  s.timeOffset += 86_400_000;
                  toast("Demo clock +1 day");
                  render();
                },
              },
              "+1 day (demo)",
            )
          : null,
        h(
          "div",
          { class: "sp-fee", "data-testid": "fee" },
          "Platform fee: " + (sel || 1) + " × " + fee.per + " " + fee.symbol + " = ",
          h("strong", null, +fee.fee.toFixed(6) + " " + fee.symbol),
          fee.capped ? h("span", { class: "sp-cap" }, " capped at " + fee.cap + "/tx") : h("span", { class: "sp-muted" }, " (cap " + fee.cap + "/tx)"),
        ),
      ),
    );
  }

  function grid() {
    const w = st().wallet;
    if (!w) {
      return h("section", { class: "sp-card sp-empty" }, h("p", null, "Connect a wallet — or try the Demo Wallet — to see your NFTs."));
    }
    const s = demo.demoState(p);
    const live = st().live;
    let walletIds: string[];
    let stakedIds: string[];
    if (live) {
      walletIds = live.owned;
      stakedIds = live.staked;
    } else if (isDemo()) {
      stakedIds = [...s.staked.keys()];
      walletIds = s.nfts.map((n) => n.id).filter((id) => !s.staked.has(id));
    } else {
      walletIds = [];
      stakedIds = [];
    }
    const tab = st().tab;
    const ids = tab === "wallet" ? walletIds : stakedIds;
    const sel = st().selected;
    const byId = new Map(s.nfts.map((n) => [n.id, n]));
    const now = demo.demoNow(s);
    const allSelected = ids.length > 0 && ids.every((id) => sel.has(id));

    return h(
      "section",
      { class: "sp-grid-wrap" },
      h(
        "div",
        { class: "sp-toolbar" },
        h(
          "div",
          { class: "sp-tabs", role: "tablist" },
          h("button", { class: "sp-tab" + (tab === "wallet" ? " on" : ""), role: "tab", "data-testid": "tab-wallet", onclick: () => setTab("wallet") }, "In Wallet (" + walletIds.length + ")"),
          h("button", { class: "sp-tab" + (tab === "staked" ? " on" : ""), role: "tab", "data-testid": "tab-staked", onclick: () => setTab("staked") }, "Staked (" + stakedIds.length + ")"),
        ),
        h(
          "div",
          { class: "sp-toolbar-actions" },
          h(
            "button",
            {
              class: "sp-btn sp-btn-ghost",
              "data-testid": "select-all",
              disabled: !ids.length,
              onclick: () => {
                if (allSelected) sel.clear();
                else ids.forEach((id) => sel.add(id));
                render();
              },
            },
            allSelected ? "Clear" : "Select All",
          ),
          tab === "wallet"
            ? h("button", { class: "sp-btn sp-btn-primary", "data-testid": "stake", disabled: !sel.size || st().busy, onclick: doStake }, "Stake" + (sel.size ? " " + sel.size : ""))
            : h("button", { class: "sp-btn sp-btn-primary", "data-testid": "unstake", disabled: !sel.size || st().busy, onclick: doUnstake }, "Unstake" + (sel.size ? " " + sel.size : "")),
        ),
      ),
      ids.length
        ? h(
            "div",
            { class: "sp-grid" },
            ids.map((id) => {
              const n = byId.get(id) ?? { id, name: p.name + " #" + id, image: demo.demoState(p).nfts[0]?.image ?? "", ...(() => { const m = demo.multiplierFor(p, id); return { multiplier: m.m, tier: m.tier }; })() };
              const entry = s.staked.get(id);
              const lockLeft = entry && isDemo() ? demo.unlockAt(p, entry) - now : 0;
              return h(
                "button",
                {
                  class: "sp-card sp-nft" + (sel.has(id) ? " selected" : ""),
                  "data-testid": "nft",
                  "aria-pressed": sel.has(id) ? "true" : "false",
                  onclick: () => {
                    if (sel.has(id)) sel.delete(id);
                    else sel.add(id);
                    render();
                  },
                },
                h(
                  "div",
                  { class: "sp-nft-img" },
                  h("img", { src: n.image, alt: n.name, loading: "lazy" }),
                  n.multiplier > 1 ? h("span", { class: "sp-mult", "data-testid": "mult" }, n.multiplier.toFixed(1) + "x" + (n.tier ? " · " + n.tier : "")) : null,
                  lockLeft > 0 ? h("span", { class: "sp-lock" }, "Locked " + dur(lockLeft)) : null,
                  h("span", { class: "sp-check" }, "✓"),
                ),
                h(
                  "div",
                  { class: "sp-nft-meta" },
                  h("strong", null, n.name),
                  entry && isDemo() ? h("span", { class: "sp-muted mono", "data-nft-pending": id }, demo.pendingFor(p, s, id).toFixed(5)) : h("span", { class: "sp-muted" }, n.multiplier.toFixed(1) + "x rate"),
                ),
              );
            }),
          )
        : h("div", { class: "sp-card sp-empty" }, tab === "wallet" ? (live || isDemo() ? "No eligible NFTs in this wallet." : "Live NFT loading starts once this pool's contract is live.") : "Nothing staked yet — pick NFTs from In Wallet and hit Stake."),
    );
  }

  function footer() {
    return h(
      "footer",
      { class: "sp-footer" },
      h("span", null, "Powered by ", h("a", { href: "#/" }, "BIG Staking")),
      h("span", { class: "sp-muted" }, p.stakingMode === "freeze" ? "NFTs never leave your wallet" : "Emergency unstake always available"),
    );
  }

  // ---------------------------------------------------------------- actions

  function setTab(t: UiState["tab"]) {
    st().tab = t;
    st().selected.clear();
    render();
  }

  async function withBusy(fn: () => Promise<void>) {
    st().busy = true;
    render();
    try {
      await fn();
    } catch (e) {
      toast((e as Error).message || "Transaction failed", "err");
    } finally {
      st().busy = false;
      render();
    }
  }

  function doStake() {
    const ids = [...st().selected];
    const live = st().live;
    if (live) {
      return withBusy(async () => {
        await live.client.ensureApproval(p.collectionAddress);
        const tx = await live.client.stake(ids.map(BigInt));
        toast("Stake submitted: " + short(tx, 6));
        st().selected.clear();
        await refreshLive();
      });
    }
    const s = demo.demoState(p);
    const fee = demo.feeFor(p, ids.length);
    demo.stake(p, s, ids);
    st().selected.clear();
    st().tab = "staked";
    toast("Staked " + ids.length + " NFT" + (ids.length > 1 ? "s" : "") + " · fee " + +fee.fee.toFixed(6) + " " + fee.symbol);
    render();
  }

  function doUnstake() {
    const ids = [...st().selected];
    const live = st().live;
    if (live) {
      return withBusy(async () => {
        const tx = await live.client.unstake(ids.map(BigInt));
        toast("Unstake submitted: " + short(tx, 6));
        st().selected.clear();
        await refreshLive();
      });
    }
    const s = demo.demoState(p);
    const before = s.claimed;
    const r = demo.unstake(p, s, ids);
    st().selected.clear();
    if (r.locked.length) toast(r.locked.length + " NFT(s) still locked — try “+1 day (demo)”", "err");
    if (r.ok.length) toast("Unstaked " + r.ok.length + " · paid " + (s.claimed - before).toFixed(4) + " " + sym());
    render();
  }

  function doClaim() {
    const live = st().live;
    if (live) {
      return withBusy(async () => {
        const tx = await live.client.claim(live.staked.map(BigInt));
        toast("Claim submitted: " + short(tx, 6));
        await refreshLive();
      });
    }
    if (!isDemo()) return toast("Connect the Demo Wallet to try claiming", "info");
    const s = demo.demoState(p);
    const amt = demo.claim(p, s);
    toast("Claimed " + amt.toFixed(4) + " " + sym());
    render();
  }

  // ---------------------------------------------------------------- render & tick

  function render() {
    applyTheme(root, p.theme);
    page.replaceChildren(hero(), h("main", { class: "sp-main" }, stats(), walletBar(), rewards(), grid()), footer());
  }

  const tick = setInterval(() => {
    if (!root.isConnected) return;
    if (!isDemo()) return;
    const s = demo.demoState(p);
    const total = root.querySelector('[data-pending="total"]');
    if (total) total.textContent = demo.totalPending(p, s).toFixed(6);
    root.querySelectorAll<HTMLElement>("[data-nft-pending]").forEach((el) => {
      el.textContent = demo.pendingFor(p, s, el.dataset.nftPending!).toFixed(5);
    });
  }, 100);

  const off = onWalletsChanged(() => {
    if (!st().wallet) render();
  });

  render();
  return {
    root,
    update(next: Project) {
      if (next.slug !== p.slug) {
        const prev = uiFor(p.slug);
        ui.set(next.slug, prev);
      }
      p = next;
      render();
    },
    destroy() {
      clearInterval(tick);
      off();
    },
  };
}

function dur(ms: number): string {
  const d = Math.floor(ms / 86_400_000);
  const hh = Math.floor((ms % 86_400_000) / 3_600_000);
  return d ? d + "d " + hh + "h" : hh + "h " + Math.floor((ms % 3_600_000) / 60_000) + "m";
}

function svgIcon(path: string): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  const pth = document.createElementNS(ns, "path");
  pth.setAttribute("d", path);
  pth.setAttribute("fill", "currentColor");
  svg.appendChild(pth);
  return svg;
}
