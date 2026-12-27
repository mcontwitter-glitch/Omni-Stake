import { CHAINS, LABEL_MAX, chainType, labelFor, resolveTheme, type LabelKey, type Project } from "../../shared/schema.ts";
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
  /** Studio only: switch Edit / Interact mode and highlight the selected section. */
  setEdit(state: EditState): void;
  root: HTMLElement;
}

export type EditSection =
  | "hero" | "logo" | "name" | "tagline" | "socials" | "pills" | "stats" | "wallet"
  | "rewards" | "buttons" | "nfts" | "badges" | "background" | "footer";

export const SECTION_LABELS: Record<EditSection, string> = {
  hero: "Hero banner",
  logo: "Logo",
  name: "Project name",
  tagline: "Tagline",
  socials: "Social links",
  pills: "Status pills",
  stats: "Stats cards",
  wallet: "Wallet bar",
  rewards: "Rewards panel",
  buttons: "Buttons",
  nfts: "NFT cards",
  badges: "Multiplier badges",
  background: "Page background",
  footer: "Footer",
};

export interface EditState {
  mode: "edit" | "interact";
  selected: EditSection | null;
}

/** Hooks the Founder Studio passes in; the public portal never gets these, so it never shows edit UI. */
export interface EditorHooks {
  select(section: EditSection, opts: { inline: boolean }): void;
  /** field: "name" | "tagline" | "labels.<key>"; commit=false while typing, true on Enter/blur (Esc sends the original). */
  inline(field: string, value: string, commit: boolean): void;
  logo(anchor: HTMLElement | null): void;
}

export interface PortalOptions {
  preview?: boolean; // studio preview: auto-connect the demo wallet
  editor?: EditorHooks;
}

const ICON_PENCIL = "M3 17.25V21h3.75L17.8 9.94l-3.75-3.75L3 17.25Zm17.7-10.2a1 1 0 0 0 0-1.42l-2.33-2.33a1 1 0 0 0-1.42 0l-1.83 1.83 3.75 3.75 1.83-1.83Z";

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

  // ---------------------------------------------------------------- studio edit layer
  const editor = opts.editor;
  let edit: EditState = { mode: editor ? "edit" : "interact", selected: null };
  const editing = () => !!editor && edit.mode === "edit";
  let inlineEl: HTMLElement | null = null;
  const hoverTag = h("div", { class: "sp-edit-tag sp-edit-hover", "aria-hidden": "true" });
  const selTag = h("div", { class: "sp-edit-tag sp-edit-sel", "aria-hidden": "true" });
  let hovered: HTMLElement | null = null;
  const L = (k: LabelKey) => labelFor(p, k);

  function pencil(section: EditSection, label = SECTION_LABELS[section]) {
    return h(
      "span",
      { class: "sp-pencil", role: "button", tabindex: 0, "aria-label": "Edit " + label.toLowerCase(), title: "Edit " + label.toLowerCase(), "data-pencil": section, "data-testid": "pencil-" + section },
      svgIcon(ICON_PENCIL),
    );
  }

  /** Mark an element as an editable section (studio only). pin = show a pencil; inline = editable text field key. */
  function ed<T extends HTMLElement>(el: T, section: EditSection, o: { pin?: boolean; inline?: string } = {}): T {
    if (!editor) return el;
    el.dataset.edit = section;
    el.dataset.editLabel = SECTION_LABELS[section];
    if (o.inline) el.dataset.inline = o.inline;
    if (edit.selected === section && !o.inline) el.classList.add("sp-selected");
    if (editing() && o.pin !== false) el.appendChild(pencil(section));
    return el;
  }

  function placeTag(tag: HTMLElement, el: HTMLElement | null, text: string) {
    if (!el || !el.isConnected) {
      tag.style.display = "none";
      return;
    }
    const rr = root.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    tag.textContent = text;
    tag.style.display = "block";
    tag.style.left = Math.max(4, er.left - rr.left) + "px";
    tag.style.top = Math.max(4, er.top - rr.top - 24) + "px";
  }

  function refreshSelTag() {
    const el = edit.selected && editing() ? root.querySelector<HTMLElement>('.sp-selected[data-edit="' + edit.selected + '"]') : null;
    placeTag(selTag, el, edit.selected ? "✎ " + SECTION_LABELS[edit.selected] : "");
  }

  function inlineValue(key: string): string {
    if (key === "name") return p.name;
    if (key === "tagline") return p.tagline;
    return L(key.slice(7) as LabelKey);
  }

  function startInline(key: string) {
    const el = root.querySelector<HTMLElement>('[data-inline="' + key + '"]');
    if (!el || !editor) return;
    const original = inlineValue(key);
    const max = key === "name" ? 64 : key === "tagline" ? 160 : LABEL_MAX;
    el.querySelectorAll(".sp-pencil").forEach((n) => n.remove());
    el.classList.remove("sp-placeholder");
    el.textContent = original;
    inlineEl = el;
    el.classList.add("sp-inline-editing");
    el.contentEditable = "plaintext-only";
    if (el.contentEditable !== "plaintext-only") el.contentEditable = "true";
    el.spellcheck = false;
    el.setAttribute("role", "textbox");
    el.setAttribute("aria-label", "Edit " + (key === "name" ? "project name" : key === "tagline" ? "tagline" : "label") + " — Enter to save, Esc to cancel");
    el.dataset.testid = "inline-editor";
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    let done = false;
    const onInput = () => {
      let v = (el.textContent ?? "").replace(/[\r\n]+/g, " ");
      if (v.length > max) {
        v = v.slice(0, max);
        el.textContent = v;
        const r2 = document.createRange();
        r2.selectNodeContents(el);
        r2.collapse(false);
        sel?.removeAllRanges();
        sel?.addRange(r2);
      }
      editor.inline(key, v, false);
    };
    const finish = (commit: boolean) => {
      if (done) return;
      done = true;
      el.removeEventListener("input", onInput);
      el.removeEventListener("keydown", onKey);
      el.removeEventListener("blur", onBlur);
      el.contentEditable = "false";
      inlineEl = null;
      let v = commit ? (el.textContent ?? "").replace(/\s+/g, " ").trim() : original;
      if (!v && key === "name") v = original; // a name is required
      editor.inline(key, v, true);
      render();
    };
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        finish(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        finish(false);
      }
    };
    const onBlur = () => finish(true);
    el.addEventListener("input", onInput);
    el.addEventListener("keydown", onKey);
    el.addEventListener("blur", onBlur);
  }

  function activate(target: HTMLElement) {
    if (!editor) return;
    const pin = target.closest<HTMLElement>("[data-pencil]");
    const host = target.closest<HTMLElement>("[data-edit]");
    const section = (pin?.dataset.pencil ?? host?.dataset.edit ?? "background") as EditSection;
    if (section === "logo") {
      edit.selected = "logo";
      editor.select("logo", { inline: false });
      editor.logo(root.querySelector<HTMLElement>(".sp-logo-wrap"));
      return;
    }
    let key: string | undefined;
    if (pin) key = pin.parentElement?.dataset.inline;
    else key = target.closest<HTMLElement>("[data-inline]")?.dataset.inline;
    editor.select(section, { inline: !!key });
    if (key) startInline(key);
  }

  if (editor) {
    root.addEventListener(
      "click",
      (e) => {
        if (!editing()) return;
        const t = e.target as HTMLElement;
        if (inlineEl && inlineEl.contains(t)) return;
        e.preventDefault();
        e.stopPropagation();
        activate(t);
      },
      true,
    );
    root.addEventListener(
      "keydown",
      (e) => {
        if (!editing() || inlineEl) return;
        if (e.key !== "Enter" && e.key !== " ") return;
        const t = e.target as HTMLElement;
        if (!t.closest("[data-pencil], [data-edit]")) return;
        e.preventDefault();
        e.stopPropagation();
        activate(t);
      },
      true,
    );
    root.addEventListener("mouseover", (e) => {
      if (!editing()) return;
      const el = (e.target as HTMLElement).closest<HTMLElement>("[data-edit]");
      if (el === hovered) return;
      hovered?.classList.remove("sp-hovered");
      hovered = el;
      el?.classList.add("sp-hovered");
      placeTag(hoverTag, el, el ? el.dataset.editLabel ?? "" : "");
      if (!el) placeTag(hoverTag, page, SECTION_LABELS.background);
    });
    root.addEventListener("mouseleave", () => {
      hovered?.classList.remove("sp-hovered");
      hovered = null;
      hoverTag.style.display = "none";
    });
  }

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
    const showLogo = !resolveTheme(t).logoHidden;
    const taglineEl = p.tagline
      ? h("p", { class: "sp-tagline" }, p.tagline)
      : editing()
        ? h("p", { class: "sp-tagline sp-placeholder" }, "Add a tagline")
        : null;
    const logoEl = showLogo
      ? ed(h("span", { class: "sp-logo-wrap" }, h("img", { class: "sp-logo", src: logoSrc(p.name, t), alt: p.name + " logo", width: 88, height: 88 })), "logo")
      : editing()
        ? ed(h("span", { class: "sp-logo-wrap sp-logo-hidden" }, h("span", { class: "sp-logo sp-logo-ghost" }, "+")), "logo")
        : null;
    return ed(h(
      "header",
      { class: "sp-hero", style: banner ? { "--sp-banner": banner } : undefined },
      h("div", { class: "sp-hero-overlay" }),
      h(
        "div",
        { class: "sp-hero-inner" },
        logoEl,
        h(
          "div",
          { class: "sp-hero-text" },
          ed(h(
            "div",
            { class: "sp-badges" },
            h("span", { class: "sp-badge sp-chain", style: { "--chain": ch.color } }, h("i", { class: "dot" }), ch.name),
            h("span", { class: "sp-badge" }, p.stakingMode === "freeze" ? "Non-Custodial Freeze" : "Vault Staking"),
            p.lockupDays ? h("span", { class: "sp-badge" }, p.lockupDays + "d lockup") : h("span", { class: "sp-badge" }, "No lockup"),
            p.demo ? h("span", { class: "sp-badge sp-badge-demo" }, "Preview pool") : null,
          ), "pills"),
          ed(h("h1", { class: "sp-title" }, p.name || "Untitled Project"), "name", { inline: "name" }),
          taglineEl ? ed(taglineEl, "tagline", { inline: "tagline" }) : null,
          socials.length
            ? ed(h(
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
              ), "socials")
            : editing()
              ? ed(h("div", { class: "sp-socials" }, h("span", { class: "sp-social sp-placeholder" }, "+ Add social links")), "socials")
              : null,
        ),
      ),
    ), "hero");
  }

  function stats() {
    const s = demo.demoState(p);
    const staked = p.stats.staked + (isDemo() ? s.staked.size : 0);
    const pct = p.stats.supply ? Math.min(100, (staked / p.stats.supply) * 100) : 0;
    let first = true;
    const card = (key: LabelKey, value: string, sub: string, extra?: Node) => {
      const c = ed(
        h("div", { class: "sp-card sp-stat" }, ed(h("div", { class: "sp-stat-label" }, L(key)), "stats", { inline: "labels." + key, pin: false }), h("div", { class: "sp-stat-value" }, value), h("div", { class: "sp-stat-sub" }, sub), extra),
        "stats",
        { pin: first },
      );
      first = false;
      return c;
    };
    return h(
      "section",
      { class: "sp-stats" },
      card("statRate", fmt(p.dailyEmission, 4) + " " + sym(), "per 1.0x NFT / day"),
      card("statLockup", p.lockupDays ? p.lockupDays + " days" : "None", p.lockupDays ? "unstake after lock" : "unstake anytime"),
      card("statStaked", fmt(staked, 0) + (p.stats.supply ? " / " + fmt(p.stats.supply, 0) : ""), pct.toFixed(1) + "% of supply", h("div", { class: "sp-bar" }, h("i", { style: { width: pct + "%" } }))),
      card("statPool", fmt(p.stats.rewardPool) + " " + sym(), "funded & claimable"),
    );
  }

  function walletBar() {
    const w = st().wallet;
    const ct = chainType(p.chain);
    if (w) {
      return ed(h(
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
      ), "wallet");
    }
    const options = ct === "solana" ? solanaOptions() : evmOptions();
    return ed(h(
      "section",
      { class: "sp-card sp-wallet sp-wallet-empty" },
      h("div", null, ed(h("strong", null, L("connectTitle")), "wallet", { inline: "labels.connectTitle", pin: false }), h("div", { class: "sp-muted" }, ct === "solana" ? "Solflare, Backpack or any Wallet Standard wallet" : "Any EIP-6963 / injected EVM wallet")),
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
    ), "wallet");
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
    return ed(h(
      "section",
      { class: "sp-card sp-rewards" },
      h(
        "div",
        { class: "sp-rewards-main" },
        ed(h("div", { class: "sp-stat-label" }, L("rewardsTitle")), "rewards", { inline: "labels.rewardsTitle", pin: false }),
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
        ed(h("button", { class: "sp-btn sp-btn-primary", "data-testid": "claim", disabled: st().busy, onclick: doClaim }, L("claimButton")), "buttons"),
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
    ), "rewards");
  }

  function grid() {
    const w = st().wallet;
    if (!w) {
      return ed(h("section", { class: "sp-card sp-empty" }, h("p", null, "Connect a wallet — or try the Demo Wallet — to see your NFTs.")), "nfts");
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
    let badgePinned = false;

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
            ? h("button", { class: "sp-btn sp-btn-primary", "data-testid": "stake", disabled: !sel.size || st().busy, onclick: doStake }, L("stakeButton") + (sel.size ? " " + sel.size : ""))
            : h("button", { class: "sp-btn sp-btn-danger", "data-testid": "unstake", disabled: !sel.size || st().busy, onclick: doUnstake }, L("unstakeButton") + (sel.size ? " " + sel.size : "")),
        ),
      ),
      ids.length
        ? h(
            "div",
            { class: "sp-grid" },
            ids.map((id, idx) => {
              const n = byId.get(id) ?? { id, name: p.name + " #" + id, image: demo.demoState(p).nfts[0]?.image ?? "", ...(() => { const m = demo.multiplierFor(p, id); return { multiplier: m.m, tier: m.tier }; })() };
              const entry = s.staked.get(id);
              const lockLeft = entry && isDemo() ? demo.unlockAt(p, entry) - now : 0;
              return ed(h(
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
                  n.multiplier > 1 ? ed(h("span", { class: "sp-mult", "data-testid": "mult" }, n.multiplier.toFixed(1) + "x" + (n.tier ? " · " + n.tier : "")), "badges", { pin: !badgePinned && (badgePinned = true) }) : null,
                  lockLeft > 0 ? h("span", { class: "sp-lock" }, "Locked " + dur(lockLeft)) : null,
                  h("span", { class: "sp-check" }, "✓"),
                ),
                h(
                  "div",
                  { class: "sp-nft-meta" },
                  h("strong", null, n.name),
                  entry && isDemo() ? h("span", { class: "sp-muted mono", "data-nft-pending": id }, demo.pendingFor(p, s, id).toFixed(5)) : h("span", { class: "sp-muted" }, n.multiplier.toFixed(1) + "x rate"),
                ),
              ), "nfts", { pin: idx === 0 });
            }),
          )
        : ed(h("div", { class: "sp-card sp-empty" }, tab === "wallet" ? (live || isDemo() ? "No eligible NFTs in this wallet." : "Live NFT loading starts once this pool's contract is live.") : "Nothing staked yet — pick NFTs from In Wallet and hit Stake."), "nfts", { pin: false }),
    );
  }

  function footer() {
    return ed(h(
      "footer",
      { class: "sp-footer" },
      h("span", null, "Powered by ", h("a", { href: "#/" }, "OmniStake")),
      ed(h("span", { class: "sp-muted" }, L("footerNote")), "footer", { inline: "labels.footerNote", pin: false }),
    ), "footer");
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
    hovered = null;
    page.replaceChildren(hero(), h("main", { class: "sp-main" }, stats(), walletBar(), rewards(), grid()), footer());
    if (!editor) return;
    root.classList.toggle("sp-editing", editing());
    root.classList.toggle("sp-bg-selected", editing() && edit.selected === "background");
    // every remaining button / tab is "Buttons"
    page.querySelectorAll<HTMLElement>(".sp-btn:not([data-edit]), .sp-tab:not([data-edit])").forEach((b) => ed(b, "buttons", { pin: false }));
    if (editing()) {
      page.prepend(h("div", { class: "sp-bg-pin" }, pencil("background")));
      if (!hoverTag.isConnected) root.append(hoverTag, selTag);
      hoverTag.style.display = "none";
      requestAnimationFrame(refreshSelTag);
    } else {
      hoverTag.remove();
      selTag.remove();
    }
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
      if (inlineEl) return; // don't clobber the caret mid-edit; finish() re-renders
      render();
    },
    setEdit(state: EditState) {
      edit = { ...state };
      if (inlineEl) return;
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
