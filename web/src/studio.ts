import {
  CHAINS,
  FONTS,
  PLATFORM,
  PRESETS,
  PRESET_LABELS,
  chainType,
  slugify,
  themeFromPreset,
  validateProject,
  resolveTheme,
  randomPalette,
  normalizeThemeInput,
  contrastRatio,
  contrastGrade,
  EXTRA_COLOR_KEYS,
  type BgStyle,
  type ChainId,
  type Project,
  type Theme,
} from "../../shared/schema.ts";
import { apiBase, saveProject } from "./api.ts";
import { mountPortal, type PortalHandle } from "./portal.ts";
import { copy, download, h, toast } from "./util.ts";
import { authHeaders, evmOptions, solanaOptions, startDiscovery, type ConnectedWallet } from "./wallets.ts";

type Tab = "theme" | "brand" | "pool" | "export";

export function blankProject(): Project {
  const now = new Date().toISOString();
  return {
    slug: "my-collection",
    name: "My Collection",
    tagline: "Stake your NFTs, earn rewards every second.",
    chain: "solana",
    collectionAddress: "",
    rewardToken: { symbol: "REWARD", address: "", decimals: 9 },
    dailyEmission: 10,
    lockupDays: 0,
    stakingMode: "freeze",
    tiers: [
      { label: "1:1", multiplier: 3, tokenIds: ["1"] },
      { label: "Rare", multiplier: 1.5, tokenIds: ["3", "5"] },
    ],
    socials: { x: "", discord: "", website: "" },
    theme: themeFromPreset("midnight-neon"),
    stats: { staked: 0, supply: 5000, rewardPool: 1_000_000 },
    createdAt: now,
    updatedAt: now,
  };
}

export function toUnits(amount: number, decimals: number): string {
  if (!Number.isFinite(amount) || amount < 0) return "0";
  const [i, f = ""] = amount.toString().includes("e") ? [amount.toFixed(decimals)] : amount.toString().split(".");
  const frac = (f + "0".repeat(decimals)).slice(0, decimals);
  return (BigInt(i) * 10n ** BigInt(decimals) + BigInt(frac || "0")).toString();
}

export function onchainSummary(p: Project): string {
  const lockSecs = Math.round(p.lockupDays * 86400);
  const daily = toUnits(p.dailyEmission, p.rewardToken.decimals);
  const sym = p.rewardToken.symbol || "TOKEN";
  const ch = CHAINS[p.chain];
  const lines: string[] = [];
  if (chainType(p.chain) === "evm") {
    lines.push("// MultiCollectionStaking on " + ch.name + " — one tx, no bytecode deploy");
    lines.push("createPool(");
    lines.push("  nftCollection       = " + (p.collectionAddress || "<collection 0x…>") + ",");
    lines.push("  rewardToken         = " + (p.rewardToken.address || "<reward token 0x…>") + ",");
    lines.push("  dailyEmissionPerNft = " + daily + ",  // " + p.dailyEmission + " " + sym + " × 10^" + p.rewardToken.decimals);
    lines.push("  lockupSeconds       = " + lockSecs + "  // " + p.lockupDays + " days");
    lines.push(")  → poolId");
    for (const t of p.tiers.filter((t) => t.tokenIds.length)) {
      const bps = Math.round(t.multiplier * 10000);
      lines.push("setTokenMultipliers(poolId, [" + t.tokenIds.join(", ") + "], [" + t.tokenIds.map(() => bps).join(", ") + "])  // " + t.label + " = " + t.multiplier.toFixed(1) + "x");
    }
    lines.push("IERC20(rewardToken).approve(staking, amount); fundRewards(poolId, amount)");
    lines.push("// fee: " + PLATFORM.feePerNft.evm + " " + ch.native + " per NFT, capped " + PLATFORM.maxFeePerTx.evm + "/tx → " + PLATFORM.treasuryEvm);
  } else {
    lines.push("// nft_staking program " + PLATFORM.solanaProgramId);
    lines.push("create_pool({");
    lines.push("  collection_key:         " + (p.collectionAddress || "<verified collection mint>") + ",");
    lines.push("  verify_mode:            0, // verified collection (1 = verified creator)");
    lines.push("  daily_emission_per_nft: " + daily + ", // " + p.dailyEmission + " " + sym + " × 10^" + p.rewardToken.decimals);
    lines.push("  lockup_seconds:         " + lockSecs + ",");
    lines.push("  staking_mode:           " + (p.stakingMode === "freeze" ? "FreezeDelegate // non-custodial" : "Vault // custodial"));
    lines.push("})  reward_mint = " + (p.rewardToken.address || "<SPL reward mint>"));
    for (const t of p.tiers.filter((t) => t.tokenIds.length)) {
      lines.push("set_rarity_multiplier(" + Math.round(t.multiplier * 10000) + ")  // " + t.label + " " + t.multiplier.toFixed(1) + "x for mints: " + t.tokenIds.join(", "));
    }
    lines.push("fund_rewards(amount)");
    lines.push("// fee: " + PLATFORM.feePerNft.solana + " SOL per NFT, capped " + PLATFORM.maxFeePerTx.solana + "/tx (enforced across batched ixs)");
  }
  return lines.join("\n");
}

export function mountStudio(host: HTMLElement, initial: Project | null): () => void {
  startDiscovery();
  const draft: Project = structuredClone(initial ?? blankProject());
  const originalSlug = initial?.slug;
  let slugTouched = !!initial;
  let tab: Tab = "theme";
  let founder: ConnectedWallet | null = null;
  let preview: PortalHandle | null = null;
  let device: "desktop" | "mobile" = "desktop";
  let raf = 0;

  const panelBody = h("div", { class: "st-body" });
  const errorsEl = h("div", { class: "st-errors", "aria-live": "polite" });
  const previewHost = h("div", { class: "preview-host", "data-testid": "preview" });
  const frame = h("div", { class: "preview-frame" }, previewHost);
  const urlChip = h("code", { class: "st-url" });
  const titleEl = h("div", { class: "st-title-name" });

  function schedule() {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      preview?.update(structuredClone(draft));
      urlChip.textContent = "#/s/" + draft.slug;
      titleEl.textContent = draft.name || "Untitled";
      refreshContrast();
      const errs = validateProject(draft);
      errorsEl.replaceChildren(...errs.map((e) => h("div", null, "• " + e)));
    });
  }

  let lastPreset = draft.theme.preset in PRESETS ? draft.theme.preset : "midnight-neon";
  const openSecs = new Set<string>(["presets", "background"]);
  let contrastEl: HTMLElement | null = null;
  const colorInputs = new Map<string, Set<{ col: HTMLInputElement; txt: HTMLInputElement }>>();

  const setTheme = <K extends keyof Theme>(k: K, v: Theme[K], rerender = false) => {
    draft.theme[k] = v;
    if (k !== "preset") draft.theme.preset = "custom";
    schedule();
    refreshContrast();
    if (rerender) renderPanel();
  };

  function refreshContrast() {
    if (!contrastEl) return;
    const r = resolveTheme(draft.theme);
    const ratio = contrastRatio(r.buttonPrimaryText, r.buttonPrimaryBg);
    const grade = contrastGrade(ratio);
    contrastEl.dataset.grade = grade;
    contrastEl.replaceChildren(
      h("span", { class: "st-contrast-sample", style: { background: r.buttonPrimaryBg, color: r.buttonPrimaryText } }, "Stake"),
      h("span", null, "Primary button contrast ", h("strong", null, ratio.toFixed(2) + ":1")),
      h("b", { "data-testid": "contrast-grade" }, grade === "Low" ? "Low contrast" : grade + " ✓"),
    );
  }

  // ---------------------------------------------------------------- field builders

  const field = (label: string, control: Node, hint?: string) => h("label", { class: "st-field" }, h("span", { class: "st-label" }, label), control, hint ? h("span", { class: "st-hint" }, hint) : null);

  type ColorKey = "bg" | "surface" | "primary" | "secondary" | "text" | "muted" | (typeof EXTRA_COLOR_KEYS)[number];

  function colorField(label: string, key: ColorKey) {
    const value = resolveTheme(draft.theme)[key] as string;
    const txt = h("input", { class: "st-input mono", value, maxlength: 7, "data-testid": "hex-" + key, "aria-label": label + " hex" });
    const col = h("input", { type: "color", class: "st-color", value, "data-testid": "color-" + key, "aria-label": label });
    const pair = { col, txt };
    if (!colorInputs.has(key)) colorInputs.set(key, new Set());
    colorInputs.get(key)!.add(pair);
    const apply = (v: string) => {
      for (const p of colorInputs.get(key) ?? []) {
        if (p.col !== col) p.col.value = v;
        if (p.txt !== txt) p.txt.value = v;
      }
      setTheme(key, v.toLowerCase());
    };
    col.addEventListener("input", () => {
      txt.value = col.value;
      apply(col.value);
    });
    txt.addEventListener("input", () => {
      if (/^#[0-9a-fA-F]{6}$/.test(txt.value)) {
        col.value = txt.value.toLowerCase();
        apply(txt.value);
      }
    });
    return h("div", { class: "st-color-row" }, h("span", { class: "st-label" }, label), h("div", { class: "st-color-ctl" }, col, txt));
  }

  type NumKey = "bgGradientAngle" | "meshIntensity" | "gridOpacity" | "gridSize" | "dotSpacing" | "dotOpacity" | "bgImageBlur" | "bgOverlayOpacity" | "noiseOpacity" | "surfaceOpacity" | "glassBlur";
  function rangeT(label: string, key: NumKey, min: number, max: number, unit: string, testid?: string, step = 1) {
    return range(label, min, max, step, () => resolveTheme(draft.theme)[key], (v) => setTheme(key, v), unit, testid);
  }

  function toggleT(label: string, key: "noiseEnabled" | "bgGradientMidEnabled", testid: string) {
    const cb = h("input", { type: "checkbox", checked: !!resolveTheme(draft.theme)[key], "data-testid": testid });
    cb.addEventListener("change", () => setTheme(key, cb.checked, true));
    return h("label", { class: "st-toggle" }, h("span", null, label), cb);
  }

  function sec(id: string, title: string, children: (Node | null | false)[]) {
    const d = h("details", { class: "st-sec", open: openSecs.has(id), "data-sec": id }, h("summary", null, title), h("div", { class: "st-sec-body" }, children.filter(Boolean) as Node[]));
    d.addEventListener("toggle", () => (d.open ? openSecs.add(id) : openSecs.delete(id)));
    return d;
  }

  const branding = () => ({ logoUrl: draft.theme.logoUrl, bannerUrl: draft.theme.bannerUrl, customCss: draft.theme.customCss, bgImage: draft.theme.bgImage });

  function range(label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, unit = "", testid?: string) {
    const out = h("span", { class: "st-range-val" }, get() + unit);
    const r = h("input", { type: "range", min, max, step, value: String(get()), class: "st-range", "data-testid": testid });
    r.addEventListener("input", () => {
      set(Number(r.value));
      out.textContent = r.value + unit;
    });
    return h("label", { class: "st-field" }, h("span", { class: "st-label" }, label, out), r);
  }

  function segmented<T extends string>(label: string, options: [T, string][], get: () => T, set: (v: T) => void, testid?: string, cls = "") {
    return h(
      "div",
      { class: "st-field" },
      h("span", { class: "st-label" }, label),
      h(
        "div",
        { class: "st-seg " + cls, "data-testid": testid },
        options.map(([v, l]) =>
          h(
            "button",
            {
              type: "button",
              class: "st-seg-btn" + (get() === v ? " on" : ""),
              "data-value": v,
              onclick: () => {
                set(v);
                renderPanel();
              },
            },
            l,
          ),
        ),
      ),
    );
  }

  function text(label: string, get: () => string, set: (v: string) => void, opts: { placeholder?: string; hint?: string; testid?: string; mono?: boolean } = {}) {
    const i = h("input", { class: "st-input" + (opts.mono ? " mono" : ""), value: get(), placeholder: opts.placeholder ?? "", "data-testid": opts.testid });
    i.addEventListener("input", () => {
      set(i.value);
      schedule();
    });
    return field(label, i, opts.hint);
  }

  function num(label: string, get: () => number, set: (v: number) => void, opts: { min?: number; max?: number; step?: number; hint?: string; testid?: string } = {}) {
    const i = h("input", { class: "st-input", type: "number", value: String(get()), min: opts.min, max: opts.max, step: opts.step ?? "any", "data-testid": opts.testid });
    i.addEventListener("input", () => {
      const v = Number(i.value);
      if (Number.isFinite(v)) {
        set(v);
        schedule();
      }
    });
    return field(label, i, opts.hint);
  }

  // ---------------------------------------------------------------- tabs

  function themeTab() {
    const t = draft.theme;
    const r = resolveTheme(t);
    colorInputs.clear();
    const mode = r.bgStyle;
    const modeControls: (Node | null)[] =
      mode === "gradient"
        ? [
            rangeT("Gradient angle", "bgGradientAngle", 0, 360, "°", "grad-angle"),
            toggleT("3-stop gradient (mid color)", "bgGradientMidEnabled", "grad-mid-toggle"),
            h("div", { class: "st-colors" }, colorField("Start (bgColor)", "bg"), r.bgGradientMidEnabled ? colorField("Mid", "bgGradientMid") : null, colorField("End", "bgGradientEnd")),
          ]
        : mode === "mesh"
          ? [
              h("div", { class: "st-colors" }, colorField("Base (bgColor)", "bg"), colorField("Glow 1", "meshColor1"), colorField("Glow 2", "meshColor2"), colorField("Glow 3", "meshColor3")),
              rangeT("Glow intensity", "meshIntensity", 0, 100, "%", "mesh-intensity"),
            ]
          : mode === "grid"
            ? [
                h("div", { class: "st-colors" }, colorField("Base (bgColor)", "bg"), colorField("Grid lines", "gridColor")),
                rangeT("Grid opacity", "gridOpacity", 0, 100, "%", "grid-opacity"),
                rangeT("Grid size", "gridSize", 24, 96, "px", "grid-size"),
              ]
            : mode === "dots"
              ? [
                  h("div", { class: "st-colors" }, colorField("Base (bgColor)", "bg"), colorField("Dot color", "dotColor")),
                  rangeT("Dot spacing", "dotSpacing", 8, 64, "px", "dot-spacing"),
                  rangeT("Dot opacity", "dotOpacity", 0, 100, "%", "dot-opacity"),
                ]
              : mode === "image"
                ? [
                    text("Background image URL", () => t.bgImage, (v) => setTheme("bgImage", v.trim()), { placeholder: "https://…/bg.jpg", testid: "bg-image" }),
                    segmented("Image fit", [["cover", "Cover"], ["contain", "Contain"], ["repeat", "Repeat"]], () => r.bgImageFit, (v) => setTheme("bgImageFit", v), "bg-fit"),
                    rangeT("Image blur", "bgImageBlur", 0, 24, "px", "bg-blur"),
                    h("div", { class: "st-colors" }, colorField("Overlay tint", "bgOverlayColor"), colorField("Fallback (bgColor)", "bg")),
                    rangeT("Overlay opacity", "bgOverlayOpacity", 0, 90, "%", "bg-overlay"),
                  ]
                : [h("div", { class: "st-colors" }, colorField("Page background (bgColor)", "bg"))];

    const contrast = h("div", { class: "st-contrast", "data-testid": "contrast" });
    contrastEl = contrast;
    queueMicrotask(refreshContrast);

    const ta = h("textarea", {
      class: "st-input st-code",
      rows: 7,
      spellcheck: false,
      placeholder: "/* scoped to your page */\n.sp-title { letter-spacing: -0.02em; }\n.sp-nft:hover { transform: rotate(-1deg); }",
      value: t.customCss,
      "data-testid": "custom-css",
    });
    ta.addEventListener("input", () => setTheme("customCss", ta.value));
    const fontSel = h("select", { class: "st-input", "data-testid": "font" }, FONTS.map((f) => h("option", { value: f, selected: f === t.font }, f)));
    fontSel.addEventListener("change", () => setTheme("font", fontSel.value));

    return [
      sec("presets", "Presets & Quick Tools", [
        h(
          "div",
          { class: "st-presets", "data-testid": "presets" },
          Object.entries(PRESETS).map(([id, pr]) =>
            h(
              "button",
              {
                type: "button",
                class: "st-preset" + (t.preset === id ? " on" : ""),
                "data-preset": id,
                style: { "--pb": pr.bg, "--pp": pr.primary, "--ps": pr.secondary, "--pt": pr.text, "--pf": "'" + pr.font + "'" },
                onclick: () => {
                  lastPreset = id;
                  draft.theme = themeFromPreset(id, branding());
                  schedule();
                  renderPanel();
                },
              },
              h("span", { class: "st-preset-swatch" }, h("i"), h("i"), h("i")),
              h("span", { class: "st-preset-name" }, PRESET_LABELS[id]),
              h("span", { class: "st-preset-tag" }, pr.bgStyle),
            ),
          ),
        ),
        h(
          "div",
          { class: "st-tools" },
          h(
            "button",
            {
              type: "button",
              class: "st-btn",
              "data-testid": "randomize",
              onclick: () => {
                draft.theme = { ...themeFromPreset(lastPreset, branding()), font: t.font, radius: t.radius, ...randomPalette() } as Theme;
                schedule();
                renderPanel();
              },
            },
            "🎲 Randomize Palette",
          ),
          h(
            "button",
            {
              type: "button",
              class: "st-btn st-btn-ghost",
              "data-testid": "reset-preset",
              onclick: () => {
                draft.theme = themeFromPreset(lastPreset, branding());
                schedule();
                renderPanel();
                toast("Reset to " + PRESET_LABELS[lastPreset]);
              },
            },
            "↺ Reset to " + PRESET_LABELS[lastPreset],
          ),
        ),
      ]),
      sec("background", "Page Background", [
        segmented<BgStyle>(
          "Mode",
          [["solid", "Solid"], ["gradient", "Gradient"], ["mesh", "Aurora Mesh"], ["grid", "Cyber Grid"], ["dots", "Dot Matrix"], ["image", "Image"]],
          () => r.bgStyle,
          (v) => setTheme("bgStyle", v),
          "bg-style",
          "st-seg-wrap",
        ),
        ...modeControls,
        toggleT("Noise / film grain overlay", "noiseEnabled", "noise"),
        r.noiseEnabled ? rangeT("Grain opacity", "noiseOpacity", 0, 60, "%", "noise-opacity") : null,
      ]),
      sec("surfaces", "Surfaces & Borders", [
        h("div", { class: "st-colors" }, colorField("Page background", "bg"), colorField("Card / Surface", "surface"), colorField("Elevated / Hover", "surfaceElevated"), colorField("Card border", "borderColor")),
        rangeT("Surface opacity", "surfaceOpacity", 40, 100, "%", "surface-opacity"),
        rangeT("Glass blur", "glassBlur", 0, 24, "px", "glass-blur"),
        segmented("Card style", [["glass", "Glass"], ["solid", "Solid"], ["outlined", "Outlined"]], () => t.cardStyle, (v) => setTheme("cardStyle", v), "card-style"),
        range("Border radius", 0, 28, 1, () => t.radius, (v) => setTheme("radius", v), "px", "radius"),
      ]),
      sec("buttons", "Buttons & Actions", [
        h("div", { class: "st-colors" }, colorField("Primary accent", "primary"), colorField("Secondary accent", "secondary"), colorField("Primary button bg", "buttonPrimaryBg"), colorField("Primary button text", "buttonPrimaryText")),
        contrast,
        h("div", { class: "st-colors" }, colorField("Secondary button bg", "buttonSecondaryBg"), colorField("Secondary button text", "buttonSecondaryText"), colorField("Danger / Unstake", "dangerColor")),
        segmented("Button style", [["solid", "Solid"], ["gradient", "Gradient"], ["outline", "Outline"]], () => r.buttonStyle, (v) => setTheme("buttonStyle", v), "btn-style"),
      ]),
      sec("type", "Typography, Rewards & Badges", [
        field("Font family", fontSel, "Loaded from Google Fonts"),
        h(
          "div",
          { class: "st-colors" },
          colorField("Headings", "headingColor"),
          colorField("Body text", "text"),
          colorField("Muted labels", "muted"),
          colorField("Pending rewards", "rewardColor"),
          colorField("Multiplier badge bg", "badgeBg"),
          colorField("Multiplier badge text", "badgeText"),
          colorField("Chain / status pill bg", "pillBg"),
          colorField("Chain / status pill text", "pillText"),
        ),
      ]),
      sec("hero", "Hero Banner", [
        colorField("Banner tint", "heroOverlayColor"),
        range("Banner overlay opacity", 0, 0.9, 0.05, () => t.heroOverlay, (v) => setTheme("heroOverlay", v), "", "hero-overlay"),
        range("Banner height", 140, 340, 10, () => t.heroHeight, (v) => setTheme("heroHeight", v), "px", "hero-height"),
      ]),
      sec("css", "Custom CSS", [field("Custom CSS", ta, "Auto-scoped under .sp-root. @import is stripped.")]),
    ];
  }

  function brandTab() {
    const nameInput = text(
      "Project name",
      () => draft.name,
      (v) => {
        draft.name = v;
        if (!slugTouched) {
          draft.slug = slugify(v) || "my-collection";
          const s = panelBody.querySelector<HTMLInputElement>("[data-testid=slug]");
          if (s) s.value = draft.slug;
        }
      },
      { testid: "name" },
    );
    return [
      h("h3", { class: "st-h" }, "Identity"),
      nameInput,
      text(
        "Slug",
        () => draft.slug,
        (v) => {
          slugTouched = true;
          draft.slug = slugify(v);
        },
        { testid: "slug", mono: true, hint: "Your page lives at #/s/{slug}" },
      ),
      text("Tagline", () => draft.tagline, (v) => (draft.tagline = v), { testid: "tagline" }),
      h("h3", { class: "st-h" }, "Artwork"),
      text("Logo URL", () => draft.theme.logoUrl, (v) => setTheme("logoUrl", v), { placeholder: "https://…/logo.png (blank = monogram)" }),
      text("Banner URL", () => draft.theme.bannerUrl, (v) => setTheme("bannerUrl", v), { placeholder: "https://…/banner.jpg (blank = gradient)" }),
      h("h3", { class: "st-h" }, "Social links"),
      text("X / Twitter", () => draft.socials.x ?? "", (v) => (draft.socials.x = v), { placeholder: "https://x.com/…" }),
      text("Discord", () => draft.socials.discord ?? "", (v) => (draft.socials.discord = v), { placeholder: "https://discord.gg/…" }),
      text("Website", () => draft.socials.website ?? "", (v) => (draft.socials.website = v), { placeholder: "https://…" }),
      text("Telegram", () => draft.socials.telegram ?? "", (v) => (draft.socials.telegram = v), { placeholder: "https://t.me/…" }),
    ];
  }

  function poolTab() {
    const evm = chainType(draft.chain) === "evm";
    const chainSel = h(
      "select",
      { class: "st-input", "data-testid": "chain" },
      Object.values(CHAINS).map((c) => h("option", { value: c.id, selected: c.id === draft.chain }, c.name + (c.type === "evm" ? " (EVM)" : ""))),
    );
    chainSel.addEventListener("change", () => {
      const prevType = chainType(draft.chain);
      draft.chain = chainSel.value as ChainId;
      const nt = chainType(draft.chain);
      if (nt !== prevType) {
        draft.collectionAddress = "";
        draft.rewardToken.address = "";
        draft.rewardToken.decimals = nt === "evm" ? 18 : 9;
        draft.stakingMode = nt === "evm" ? "vault" : "freeze";
      }
      schedule();
      renderPanel();
    });
    const codeEl = h("pre", { class: "st-pre", "data-testid": "onchain" }, onchainSummary(draft));
    const refreshCode = () => (codeEl.textContent = onchainSummary(draft));
    const wrap = <T,>(fn: (v: T) => void) => (v: T) => {
      fn(v);
      refreshCode();
    };

    return [
      h("h3", { class: "st-h" }, "Chain & collection"),
      field("Chain", chainSel),
      text("Collection address", () => draft.collectionAddress, wrap((v: string) => (draft.collectionAddress = v.trim())), {
        mono: true,
        placeholder: evm ? "0x… ERC-721 contract" : "Verified collection mint (base58)",
        testid: "collection",
      }),
      h("h3", { class: "st-h" }, "Rewards"),
      h(
        "div",
        { class: "st-row3" },
        text("Token symbol", () => draft.rewardToken.symbol, wrap((v: string) => (draft.rewardToken.symbol = v.toUpperCase().slice(0, 10))), { testid: "symbol" }),
        num("Decimals", () => draft.rewardToken.decimals, wrap((v: number) => (draft.rewardToken.decimals = Math.max(0, Math.min(18, Math.round(v))))), { min: 0, max: 18, step: 1 }),
      ),
      text("Reward token address", () => draft.rewardToken.address, wrap((v: string) => (draft.rewardToken.address = v.trim())), { mono: true, placeholder: evm ? "0x… ERC-20" : "SPL mint" }),
      h(
        "div",
        { class: "st-row3" },
        num("Daily emission / NFT", () => draft.dailyEmission, wrap((v: number) => (draft.dailyEmission = Math.max(0, v))), { min: 0, testid: "emission" }),
        num("Lockup (days)", () => draft.lockupDays, wrap((v: number) => (draft.lockupDays = Math.max(0, Math.min(365, v)))), { min: 0, max: 365, step: 1, testid: "lockup" }),
      ),
      segmented(
        "Staking mode",
        evm ? [["vault", "Vault (custodial)"]] : [["freeze", "Non-Custodial Freeze"], ["vault", "Vault (custodial)"]],
        () => draft.stakingMode,
        (v) => {
          draft.stakingMode = v;
          schedule();
        },
        "mode",
      ),
      evm ? h("p", { class: "st-hint" }, "EVM pools use the audited-pattern vault contract with an always-on emergency unstake. Non-custodial freeze is Solana-only.") : null,
      h("h3", { class: "st-h" }, "Multiplier tiers"),
      h(
        "div",
        { class: "st-tiers", "data-testid": "tiers" },
        draft.tiers.map((t, i) =>
          h(
            "div",
            { class: "st-tier" },
            (() => {
              const l = h("input", { class: "st-input", value: t.label, placeholder: "Label", "aria-label": "Tier label" });
              l.addEventListener("input", () => {
                t.label = l.value;
                schedule();
                refreshCode();
              });
              return l;
            })(),
            (() => {
              const m = h("input", { class: "st-input", type: "number", min: 1, max: 10, step: 0.1, value: String(t.multiplier), "aria-label": "Multiplier" });
              m.addEventListener("input", () => {
                const v = Number(m.value);
                if (v >= 1 && v <= 10) {
                  t.multiplier = v;
                  schedule();
                  refreshCode();
                }
              });
              return h("div", { class: "st-mult-in" }, m, h("span", null, "x"));
            })(),
            (() => {
              const ids = h("input", { class: "st-input mono", value: t.tokenIds.join(", "), placeholder: evm ? "token IDs: 1, 7, 42" : "mints or IDs", "aria-label": "Token IDs" });
              ids.addEventListener("input", () => {
                t.tokenIds = ids.value.split(/[\s,]+/).filter(Boolean).slice(0, 500);
                schedule();
                refreshCode();
              });
              return ids;
            })(),
            h(
              "button",
              {
                type: "button",
                class: "st-icon-btn",
                "aria-label": "Remove tier",
                onclick: () => {
                  draft.tiers.splice(i, 1);
                  schedule();
                  renderPanel();
                },
              },
              "×",
            ),
          ),
        ),
        h(
          "button",
          {
            type: "button",
            class: "st-btn st-btn-ghost",
            onclick: () => {
              draft.tiers.push({ label: "Tier " + (draft.tiers.length + 1), multiplier: 2, tokenIds: [] });
              schedule();
              renderPanel();
            },
          },
          "+ Add tier",
        ),
      ),
      h("h3", { class: "st-h" }, "Display stats"),
      h(
        "div",
        { class: "st-row3" },
        num("Collection supply", () => draft.stats.supply, (v) => (draft.stats.supply = Math.max(0, Math.round(v))), { min: 0, step: 1 }),
        num("Reward pool size", () => draft.stats.rewardPool, (v) => (draft.stats.rewardPool = Math.max(0, v)), { min: 0 }),
      ),
      evm
        ? h(
            "div",
            { class: "st-row3" },
            text("Staking contract", () => draft.stakingContract ?? "", (v) => (draft.stakingContract = v.trim() || undefined), { mono: true, placeholder: "0x… (after deploy)" }),
            text("Pool ID", () => draft.poolId ?? "", (v) => (draft.poolId = v.trim() || undefined), { mono: true, placeholder: "1" }),
          )
        : null,
      h("h3", { class: "st-h" }, "On-chain call (generated)"),
      codeEl,
      h("button", { type: "button", class: "st-btn st-btn-ghost", onclick: () => copy(onchainSummary(draft)) }, "Copy call summary"),
    ];
  }

  function exportTab() {
    const fileIn = h("input", { type: "file", accept: "application/json,.json", class: "st-file" });
    fileIn.addEventListener("change", async () => {
      const f = fileIn.files?.[0];
      if (f) importJson(await f.text());
    });
    const paste = h("textarea", { class: "st-input st-code", rows: 4, placeholder: "…or paste theme / project JSON here" });
    return [
      h("h3", { class: "st-h" }, "Publish"),
      h(
        "div",
        { class: "st-stack" },
        founderBox(),
        h("button", { type: "button", class: "st-btn st-btn-primary", "data-testid": "save-2", onclick: save }, "Save project"),
        h("button", { type: "button", class: "st-btn", onclick: shareLink }, "Copy shareable link"),
        h("a", { class: "st-btn st-btn-ghost", href: "#/s/" + draft.slug, target: "_blank" }, "Open live page ↗"),
      ),
      h("h3", { class: "st-h" }, "Export"),
      h(
        "div",
        { class: "st-stack" },
        h("button", { type: "button", class: "st-btn", "data-testid": "export-theme", onclick: () => download(draft.slug + "-theme.json", JSON.stringify(draft.theme, null, 2)) }, "Export theme JSON"),
        h("button", { type: "button", class: "st-btn", onclick: () => download(draft.slug + "-project.json", JSON.stringify(draft, null, 2)) }, "Export full project JSON"),
      ),
      h("h3", { class: "st-h" }, "Import"),
      field("Theme or project JSON file", fileIn),
      paste,
      h("button", { type: "button", class: "st-btn", onclick: () => importJson(paste.value) }, "Import pasted JSON"),
    ];
  }

  function founderBox() {
    if (founder) {
      return h("div", { class: "st-founder" }, "Signing saves as ", h("strong", null, founder.name), h("code", null, founder.address.slice(0, 6) + "…" + founder.address.slice(-4)));
    }
    const opts = (chainType(draft.chain) === "solana" ? solanaOptions() : evmOptions()).filter((o) => !o.installUrl);
    return h(
      "div",
      { class: "st-founder" },
      h("span", { class: "st-hint" }, apiBase() ? "Connect your founder wallet to sign API saves:" : "No API configured — projects save to this browser (localStorage)."),
      opts.map((o) =>
        h(
          "button",
          {
            type: "button",
            class: "st-btn st-btn-ghost",
            onclick: async () => {
              try {
                founder = await o.connect();
                if (!draft.owner) draft.owner = founder.address;
                renderPanel();
              } catch (e) {
                toast((e as Error).message, "err");
              }
            },
          },
          o.name,
        ),
      ),
    );
  }

  function importJson(raw: string) {
    try {
      const obj = JSON.parse(raw) as Partial<Project> & Record<string, unknown>;
      if (obj.theme && obj.slug) {
        Object.assign(draft, structuredClone(obj));
        draft.theme = { ...themeFromPreset("midnight-neon"), ...normalizeThemeInput(obj.theme) } as Theme;
        slugTouched = true;
      } else if (obj.primary || obj.bg || obj.bgColor) {
        draft.theme = { ...draft.theme, ...normalizeThemeInput(obj) } as Theme;
      } else throw new Error("Not a BIG Staking theme or project");
      schedule();
      renderPanel();
      toast("Imported");
    } catch (e) {
      toast("Import failed: " + (e as Error).message, "err");
    }
  }

  async function save() {
    const errs = validateProject(draft);
    if (errs.length) {
      toast("Fix " + errs.length + " issue(s) before saving", "err");
      return;
    }
    const res = await saveProject(structuredClone(draft), founder ? (a, s) => authHeaders(founder!, a, s) : undefined, originalSlug);
    toast(res.message, res.remote === "error" ? "err" : "ok");
    if (location.hash !== "#/admin/" + draft.slug) history.replaceState(null, "", "#/admin/" + draft.slug);
  }

  function shareLink() {
    const url = location.href.split("#")[0] + "#/s/" + draft.slug;
    void copy(url);
  }

  // ---------------------------------------------------------------- layout

  const tabs: [Tab, string][] = [
    ["theme", "Theme"],
    ["brand", "Brand"],
    ["pool", "Pool & Chain"],
    ["export", "Save / Export"],
  ];
  const tabBar = h("div", { class: "st-tabs", role: "tablist" });

  function renderPanel() {
    tabBar.replaceChildren(
      ...tabs.map(([id, label]) =>
        h(
          "button",
          {
            type: "button",
            role: "tab",
            class: "st-tab" + (tab === id ? " on" : ""),
            "data-testid": "tab-" + id,
            onclick: () => {
              tab = id;
              renderPanel();
            },
          },
          label,
        ),
      ),
    );
    contrastEl = null;
    const content = tab === "theme" ? themeTab() : tab === "brand" ? brandTab() : tab === "pool" ? poolTab() : exportTab();
    const scroll = panelBody.scrollTop;
    panelBody.replaceChildren(...(content.filter(Boolean) as Node[]));
    panelBody.scrollTop = scroll;
  }

  const deviceBtns = h("div", { class: "st-seg st-seg-sm" });
  function renderDevice() {
    frame.dataset.device = device;
    deviceBtns.replaceChildren(
      ...(["desktop", "mobile"] as const).map((d) =>
        h(
          "button",
          {
            type: "button",
            class: "st-seg-btn" + (device === d ? " on" : ""),
            onclick: () => {
              device = d;
              renderDevice();
            },
          },
          d === "desktop" ? "Desktop" : "Mobile",
        ),
      ),
    );
  }

  const layout = h(
    "div",
    { class: "studio", "data-testid": "studio" },
    h(
      "aside",
      { class: "st-panel" },
      h(
        "div",
        { class: "st-head" },
        h("div", null, h("div", { class: "st-kicker" }, "Founder Studio"), titleEl),
        h(
          "div",
          { class: "st-head-actions" },
          h("button", { type: "button", class: "st-btn", onclick: shareLink, title: "Copy shareable link" }, "Share"),
          h("button", { type: "button", class: "st-btn st-btn-primary", "data-testid": "save", onclick: save }, "Save"),
        ),
      ),
      tabBar,
      panelBody,
      errorsEl,
    ),
    h(
      "section",
      { class: "st-preview" },
      h("div", { class: "st-preview-bar" }, h("span", { class: "st-live" }, h("i"), "Live preview"), urlChip, deviceBtns, h("a", { class: "st-btn st-btn-ghost st-btn-sm", href: "#/s/" + draft.slug, target: "_blank", onclick: (e: Event) => ((e.currentTarget as HTMLAnchorElement).href = "#/s/" + draft.slug) }, "Open ↗")),
      frame,
    ),
  );

  host.replaceChildren(layout);
  renderPanel();
  renderDevice();
  preview = mountPortal(previewHost, structuredClone(draft), { preview: true });
  schedule();
  return () => preview?.destroy();
}
