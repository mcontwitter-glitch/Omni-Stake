import { CHAINS, PLATFORM, chainType, type Project } from "../../shared/schema.ts";
import { listProjects } from "./api.ts";
import { logoSrc } from "./theme.ts";
import { fmt, h } from "./util.ts";

type Filter = "all" | "solana" | "evm";

export async function mountHome(host: HTMLElement) {
  let filter: Filter = "all";
  const projects = await listProjects();
  const gridEl = h("div", { class: "hm-grid", "data-testid": "pool-grid" });
  const tabsEl = h("div", { class: "hm-tabs", role: "tablist" });

  function card(p: Project) {
    const t = p.theme;
    const ch = CHAINS[p.chain];
    const maxMult = Math.max(1, ...p.tiers.map((x) => x.multiplier));
    return h(
      "a",
      {
        class: "hm-card",
        href: "#/s/" + p.slug,
        "data-testid": "pool-card",
        style: { "--acc": t.primary, "--acc2": t.secondary, "--cbg": t.bg, "--csurf": t.surface, "--ctext": t.text },
      },
      h("div", { class: "hm-card-banner", style: t.bannerUrl ? { backgroundImage: 'url("' + t.bannerUrl.replace(/"/g, "") + '")' } : undefined }),
      h(
        "div",
        { class: "hm-card-body" },
        h("img", { class: "hm-card-logo", src: logoSrc(p.name, t), alt: "", width: 56, height: 56 }),
        h(
          "div",
          { class: "hm-card-head" },
          h("strong", null, p.name),
          h("span", { class: "hm-chain", style: { "--chain": ch.color } }, h("i"), ch.name),
        ),
        h("p", { class: "hm-card-tag" }, p.tagline),
        h(
          "div",
          { class: "hm-card-stats" },
          h("div", null, h("span", null, "Daily"), h("b", null, fmt(p.dailyEmission, 4) + " " + p.rewardToken.symbol)),
          h("div", null, h("span", null, "Staked"), h("b", null, fmt(p.stats.staked, 0))),
          h("div", null, h("span", null, "Boost"), h("b", null, "up to " + maxMult.toFixed(1) + "x")),
        ),
        h(
          "div",
          { class: "hm-card-foot" },
          h("span", null, p.stakingMode === "freeze" ? "Non-custodial" : "Vault"),
          h("span", null, p.lockupDays ? p.lockupDays + "d lock" : "No lock"),
          h("span", { class: "hm-card-go" }, "Stake →"),
        ),
      ),
    );
  }

  function render() {
    const list = projects.filter((p) => filter === "all" || chainType(p.chain) === filter);
    tabsEl.replaceChildren(
      ...(
        [
          ["all", "All chains"],
          ["solana", "Solana"],
          ["evm", "EVM"],
        ] as [Filter, string][]
      ).map(([id, label]) =>
        h(
          "button",
          {
            class: "hm-tab" + (filter === id ? " on" : ""),
            role: "tab",
            "data-testid": "filter-" + id,
            onclick: () => {
              filter = id;
              render();
            },
          },
          label,
          h("span", { class: "hm-count" }, String(projects.filter((p) => id === "all" || chainType(p.chain) === id).length)),
        ),
      ),
    );
    gridEl.replaceChildren(
      ...list.map(card),
      h(
        "a",
        { class: "hm-card hm-card-new", href: "#/admin", "data-testid": "launch-card" },
        h("div", { class: "hm-plus" }, "+"),
        h("strong", null, "Launch your pool"),
        h("p", null, "Spin up a branded staking page on Solana or any EVM chain in one transaction."),
      ),
    );
  }

  const totalStaked = projects.reduce((a, p) => a + p.stats.staked, 0);
  host.replaceChildren(
    h(
      "div",
      { class: "hm" },
      h(
        "section",
        { class: "hm-hero" },
        h("div", { class: "hm-kicker" }, "Solana + EVM · Non-custodial or Vault · Founder-branded"),
        h("h1", null, "NFT staking that looks like ", h("em", null, "your"), " brand."),
        h(
          "p",
          { class: "hm-sub" },
          "Launch a fully custom staking portal for your collection — per-second rewards, 1:1 and rare-trait multipliers, batch stake/claim, and a flat fee capped per transaction. Self-hosted, no surprise shutdowns.",
        ),
        h(
          "div",
          { class: "hm-cta" },
          h("a", { class: "btn btn-primary", href: "#/admin", "data-testid": "cta-launch" }, "Launch Pool / Customize UI"),
          h("a", { class: "btn", href: "#/s/" + (projects[0]?.slug ?? "") }, "View a live demo"),
        ),
        h(
          "div",
          { class: "hm-metrics" },
          h("div", null, h("b", null, String(projects.length)), h("span", null, "pools")),
          h("div", null, h("b", null, fmt(totalStaked, 0)), h("span", null, "NFTs staked")),
          h("div", null, h("b", null, "6"), h("span", null, "chains")),
          h("div", null, h("b", null, PLATFORM.maxFeePerTx.evm + ""), h("span", null, "max fee / tx")),
        ),
      ),
      h(
        "section",
        { class: "hm-features" },
        [
          ["Two chain families", "Anchor program on Solana (Freeze-delegate or Vault) and one multi-tenant contract on ApeChain, BNB, Ethereum, Base and Arbitrum."],
          ["Live Founder Studio", "9 presets, 6 background modes, full color and label control, and click-to-edit, plus scoped custom CSS — with a real interactive preview."],
          ["Never trapped", "Emergency unstake is always available. Paused or empty pools lift lockups automatically."],
          ["Fair, capped fees", "Flat fee per NFT, hard-capped per transaction, routed to the platform treasury."],
        ].map(([t, d]) => h("div", { class: "hm-feature" }, h("strong", null, t), h("p", null, d))),
      ),
      h("section", { class: "hm-dir" }, h("div", { class: "hm-dir-head" }, h("h2", null, "Staking directory"), tabsEl), gridEl),
    ),
  );
  render();
}
