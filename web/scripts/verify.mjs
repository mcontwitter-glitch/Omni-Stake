// Playwright verification: home directory, branded portal demo flow, Founder Studio live preview.
// Usage: npm run build && npx vite preview --port 4177 --strictPort &  then  npm run verify
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:4177/";
const OUT = new URL("../../preview/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const errors = [];
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " — " + detail : ""));
};

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
page.on("console", (m) => m.type() === "error" && errors.push("console: " + m.text()));
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("requestfailed", (r) => errors.push("requestfailed: " + r.url() + " " + (r.failure()?.errorText ?? "")));

const cssVar = (sel, v) => page.$eval(sel, (el, v) => getComputedStyle(el).getPropertyValue(v).trim(), v);

// ---------------------------------------------------------------- 1. home
await page.goto(BASE + "#/", { waitUntil: "networkidle" });
await page.waitForSelector("[data-testid=pool-card]");
const cards = await page.locator("[data-testid=pool-card]").count();
check("home renders pool cards", cards >= 2, cards + " cards");
await page.click("[data-testid=filter-solana]");
const sol = await page.locator("[data-testid=pool-card]").count();
await page.click("[data-testid=filter-evm]");
const evm = await page.locator("[data-testid=pool-card]").count();
check("chain filter tabs", sol === 1 && evm === 1, "solana=" + sol + " evm=" + evm);
check("launch CTA present", (await page.locator("[data-testid=cta-launch]").count()) === 1);

// ---------------------------------------------------------------- 2. branded portal
await page.goto(BASE + "#/s/apex-mechs", { waitUntil: "networkidle" });
await page.waitForSelector(".sp-root .sp-title");
check("portal title", (await page.textContent(".sp-title")) === "Apex Mechs");
const primary = await cssVar(".sp-root", "--sp-primary");
check("portal custom theme applied (--sp-primary)", primary === "#ff4fa3", primary);
const font = await page.$eval(".sp-root", (el) => getComputedStyle(el).fontFamily);
check("portal custom font", font.includes("Outfit"), font);
check("wallet connect options rendered", (await page.locator(".sp-wallet-empty .sp-btn, .sp-wallet-empty a").count()) >= 2);
await page.click("[data-testid=demo-wallet]");
await page.waitForSelector("[data-testid=nft]");
const p0 = Number(await page.textContent('[data-pending="total"]'));
await page.waitForTimeout(600);
const p1 = Number(await page.textContent('[data-pending="total"]'));
check("pending rewards tick live", p1 > p0 && p0 > 0, p0 + " → " + p1);
await page.click("[data-testid=tab-wallet]");
const walletCount = await page.locator("[data-testid=nft]").count();
const mults = await page.locator("[data-testid=mult]").allTextContents();
check("multiplier badges (1:1 / Rare)", mults.some((m) => m.startsWith("3.0x")) && mults.some((m) => m.startsWith("1.5x")), mults.join(", "));
await page.click("[data-testid=select-all]");
const feeText = await page.textContent("[data-testid=fee]");
check("fee-cap breakdown shows cap", /capped at 0\.002/.test(feeText ?? ""), feeText ?? "");
await page.click("[data-testid=stake]");
await page.waitForSelector("[data-testid=tab-staked].on");
const stakedCount = await page.locator("[data-testid=nft]").count();
check("batch stake moves NFTs to Staked", stakedCount === walletCount + 2, "staked=" + stakedCount);
await page.click("[data-testid=ff]");
const beforeClaim = Number(await page.textContent('[data-pending="total"]'));
await page.click("[data-testid=claim]");
await page.waitForSelector(".toast-ok >> text=Claimed");
const afterClaim = Number(await page.textContent('[data-pending="total"]'));
check("claim pays out and resets pending", beforeClaim > 100 && afterClaim < 1, beforeClaim.toFixed(3) + " → " + afterClaim.toFixed(3));
// lockup: Apex Mechs has a 7-day lock — unstake a freshly staked NFT should be blocked
await page.locator("[data-testid=nft]").last().click();
await page.click("[data-testid=unstake]");
await page.waitForSelector(".toast-err >> text=still locked");
check("lockup enforced on unstake", true);
await page.waitForTimeout(3200); // let toasts clear for a clean screenshot
await page.evaluate(() => window.scrollTo(0, 0));

// ---------------------------------------------------------------- 3. founder studio
await page.goto(BASE + "#/admin/cyber-ronin", { waitUntil: "networkidle" });
await page.waitForSelector("[data-testid=studio] [data-testid=preview] .sp-root .sp-title");
check("studio split-screen renders", (await page.locator(".st-panel").count()) === 1 && (await page.locator(".st-preview .sp-root").count()) === 1);
const pv = "[data-testid=preview] .sp-root";
const openSec = (id) => page.$eval('details[data-sec="' + id + '"]', (d) => { d.open = true; });
const layerBg = () => page.$eval(pv + " > .sp-bg-layer", (el) => el.style.background);
const waitFor = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 4000 });
const cs = (sel, prop) => page.$eval(sel, (el, prop) => getComputedStyle(el)[prop], prop);

check("9 presets offered", (await page.locator(".st-preset").count()) === 9);
const before = await cssVar(pv, "--sp-primary");
await page.click("[data-preset=retro-terminal]");
await waitFor((s) => getComputedStyle(document.querySelector(s)).getPropertyValue("--sp-primary").trim() === "#33ff66", pv);
const after = await cssVar(pv, "--sp-primary");
const bgAttr = await page.$eval(pv, (el) => el.dataset.bg + "/" + el.dataset.card + "/" + el.dataset.btn);
const radius = await cssVar(pv, "--sp-radius");
check("preset switch updates live preview", before !== after && bgAttr === "grid/outlined/outline" && radius === "0px", before + " → " + after + ", " + bgAttr + ", r=" + radius);
check("preset font applied in preview", (await page.$eval(pv, (el) => getComputedStyle(el).fontFamily)).includes("VT323"));
for (const [id, mode, prim] of [["emerald-cyber", "dots", "#10f5a0"], ["crimson-forge", "gradient", "#ff3b3b"], ["arctic-glass", "mesh", "#2b7cff"], ["solar-flare", "mesh", "#ffb000"]]) {
  await page.click("[data-preset=" + id + "]");
  await waitFor(([s, p]) => getComputedStyle(document.querySelector(s)).getPropertyValue("--sp-primary").trim() === p, [pv, prim]);
  check("new preset " + id, (await page.$eval(pv, (el) => el.dataset.bg)) === mode, mode);
}

// --- background modes
await page.click("[data-preset=midnight-neon]");
const mode = async (m) => { await page.click('[data-testid=bg-style] [data-value="' + m + '"]'); if (m !== "image") await waitFor(([s, m]) => document.querySelector(s).dataset.bg === m, [pv, m]); else await page.waitForSelector("[data-testid=bg-image]"); };
await mode("mesh");
await page.locator("[data-testid=mesh-intensity]").fill("90");
await waitFor((s) => document.querySelector(s + " > .sp-bg-layer").style.background.includes("0.9)"), pv);
const meshBg = await layerBg();
check("mesh mode: 3 radial glows + intensity slider", (meshBg.match(/radial-gradient/g) || []).length === 3, meshBg.slice(0, 70) + "…");
await mode("gradient");
await page.locator("[data-testid=grad-angle]").fill("270");
await waitFor((s) => document.querySelector(s + " > .sp-bg-layer").style.background.includes("270deg"), pv);
const g2 = await layerBg();
await page.click("[data-testid=grad-mid-toggle]");
await waitFor((s) => (document.querySelector(s + " > .sp-bg-layer").style.background.match(/rgb\(/g) || []).length === 3, pv);
check("gradient mode: angle slider + optional 3rd stop", g2.includes("linear-gradient(270deg") && (g2.match(/rgb\(/g) || []).length === 2, g2);
await mode("grid");
await page.locator("[data-testid=grid-size]").fill("64");
await page.locator("[data-testid=grid-opacity]").fill("40");
await waitFor((s) => document.querySelector(s + " > .sp-bg-layer").style.background.includes("64px 64px"), pv);
check("grid mode: size + opacity", (await layerBg()).includes("0.4)"));
await mode("dots");
await page.locator("[data-testid=dot-spacing]").fill("40");
await waitFor((s) => document.querySelector(s + " > .sp-bg-layer").style.background.includes("40px 40px"), pv);
check("dots mode: dot matrix + spacing", (await layerBg()).includes("radial-gradient"));
await mode("image");
const img = "data:image/svg+xml," + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' width='40' height='40'><rect width='40' height='40' fill='#2b2b6b'/><circle cx='20' cy='20' r='12' fill='#ff4fa3'/></svg>");
await page.fill("[data-testid=bg-image]", img);
await page.click('[data-testid=bg-fit] [data-value="repeat"]');
await page.locator("[data-testid=bg-blur]").fill("10");
await page.locator("[data-testid=bg-overlay]").fill("70");
await waitFor((s) => document.querySelector(s + " > .sp-bg-layer").style.filter === "blur(10px)" && document.querySelector(s + " > .sp-bg-tint").style.background.includes("0.7)"), pv);
const tint = await page.$eval(pv + " > .sp-bg-tint", (el) => el.style.display + " " + el.style.background);
const imgBg = await layerBg();
check("image mode: url + repeat fit + blur + overlay tint", (await page.$eval(pv, (el) => el.dataset.bg)) === "image" && imgBg.includes("url(") && imgBg.includes("repeat") && tint.startsWith("block") && tint.includes("0.7)"), tint);
await page.click("[data-testid=noise]");
await waitFor((s) => document.querySelector(s + " > .sp-noise").style.display === "block", pv);
check("noise / film grain overlay toggle", (await page.$eval(pv, (el) => el.dataset.noise)) === "on");

// --- granular UI colours
await openSec("buttons");
await page.click('[data-testid=btn-style] [data-value="solid"]');
await page.fill("[data-testid=color-buttonPrimaryBg]", "#123456");
await page.fill("[data-testid=color-buttonPrimaryText]", "#ffffff");
await waitFor((s) => getComputedStyle(document.querySelector(s + " [data-testid=claim]")).backgroundColor === "rgb(18, 52, 86)", pv);
check("primary button bg/text colors", (await cs(pv + " [data-testid=claim]", "color")) === "rgb(255, 255, 255)");
const good = await page.textContent("[data-testid=contrast-grade]");
await page.fill("[data-testid=color-buttonPrimaryText]", "#1a3a5c");
await waitFor(() => document.querySelector("[data-testid=contrast-grade]").textContent.includes("Low"));
check("contrast check flags low contrast", /AA/.test(good ?? ""), good + " → Low contrast");
await page.fill("[data-testid=color-buttonPrimaryText]", "#ffffff");
await page.fill("[data-testid=color-dangerColor]", "#ff0055");
await page.fill("[data-testid=color-buttonSecondaryBg]", "#334455");
await waitFor((s) => getComputedStyle(document.querySelector(s + " [data-testid=select-all]")).color !== "", pv);
await openSec("type");
await page.fill("[data-testid=color-headingColor]", "#ff00aa");
await page.fill("[data-testid=color-rewardColor]", "#00ffaa");
await page.fill("[data-testid=color-badgeBg]", "#ffee00");
await page.fill("[data-testid=color-pillBg]", "#220044");
await waitFor((s) => { const c = (q, p) => { const el = document.querySelector(s + " " + q); return el ? getComputedStyle(el)[p] : ""; }; return c(".sp-title", "color") === "rgb(255, 0, 170)" && c(".sp-pending", "color") === "rgb(0, 255, 170)" && c(".sp-mult", "backgroundColor") === "rgb(255, 238, 0)" && c(".sp-badge", "backgroundColor") === "rgb(34, 0, 68)"; }, pv);
const rewardC = await cs(pv + " .sp-pending", "color");
const badgeC = await cs(pv + " .sp-mult", "backgroundColor");
const pillC = await cs(pv + " .sp-badge", "backgroundColor");
check("heading / reward / badge / pill colors", rewardC === "rgb(0, 255, 170)" && badgeC === "rgb(255, 238, 0)" && pillC === "rgb(34, 0, 68)", rewardC + " " + badgeC + " " + pillC);
await openSec("surfaces");
await page.locator("[data-testid=surface-opacity]").fill("80");
await page.locator("[data-testid=radius]").fill("20");
await waitFor((s) => getComputedStyle(document.querySelector(s)).getPropertyValue("--sp-radius").trim() === "20px" && getComputedStyle(document.querySelector(s)).getPropertyValue("--sp-card-bg").includes("0.8"), pv);
check("surface opacity + radius sliders", true);
await openSec("css");
await page.fill("[data-testid=custom-css]", ".sp-title { letter-spacing: 0.04em; }");
await waitFor((s) => getComputedStyle(document.querySelector(s + " .sp-title")).letterSpacing !== "normal", pv);
check("custom CSS scoped into preview", true);

// --- randomize + reset
const pr1 = await cssVar(pv, "--sp-primary");
await page.click("[data-testid=randomize]");
await waitFor(([s, p]) => getComputedStyle(document.querySelector(s)).getPropertyValue("--sp-primary").trim() !== p, [pv, pr1]);
check("randomize palette updates preview", (await page.$eval(pv, (el) => el.dataset.preset)) === "custom", await cssVar(pv, "--sp-primary"));
await page.click("[data-testid=reset-preset]");
await waitFor((s) => getComputedStyle(document.querySelector(s)).getPropertyValue("--sp-primary").trim() === "#7c5cff", pv);
check("reset to preset", (await page.$eval(pv, (el) => el.dataset.bg)) === "mesh");

// --- brand / pool / interactivity / save (unchanged behaviour)
await page.click("[data-testid=tab-brand]");
await page.fill("[data-testid=name]", "Cyber Ronin Clan");
await waitFor((s) => document.querySelector(s + " .sp-title")?.textContent === "Cyber Ronin Clan", pv);
check("name keystrokes update preview", true);
await page.click("[data-testid=tab-pool]");
const onchain = await page.textContent("[data-testid=onchain]");
check("pool tab generates create_pool summary", (onchain ?? "").includes("create_pool") && (onchain ?? "").includes("30000"));
await page.click("[data-testid=mode-interact]"); // preview defaults to Edit mode; Interact lets the founder try staking
await page.locator(pv + " [data-testid=tab-wallet]").click();
await page.locator(pv + " [data-testid=nft]").first().click();
await page.locator(pv + " [data-testid=stake]").click();
check("preview is interactive (stake in preview)", (await page.locator(pv + " [data-testid=tab-staked].on").count()) === 1);
await page.click("[data-testid=mode-edit]");

// --- studio screenshot: Emerald Cyber + expanded controls
await page.click("[data-testid=tab-theme]");
await page.click("[data-preset=emerald-cyber]");
await openSec("buttons");
await page.click("[data-testid=noise]");
await page.evaluate(() => { document.querySelector('details[data-sec="presets"]').open = true; document.querySelector('details[data-sec="background"]').open = true; document.querySelector(".st-body").scrollTop = 0; document.querySelector(".preview-frame").scrollTop = 0; });
await page.waitForTimeout(500);
await page.screenshot({ path: OUT + "founder-studio.png" });

// ---------------------------------------------------------------- 4. rich theme → branded portal
await page.goto(BASE + "#/admin/apex-mechs", { waitUntil: "networkidle" });
await page.waitForSelector(pv + " .sp-title");
await page.click("[data-preset=solar-flare]");
await page.locator("[data-testid=mesh-intensity]").fill("70");
await page.click("[data-testid=noise]");
await openSec("type");
await page.fill("[data-testid=color-headingColor]", "#fff1c9");
await page.fill("[data-testid=color-rewardColor]", "#ffd23f");
await page.fill("[data-testid=color-badgeBg]", "#ff2d55");
await page.fill("[data-testid=color-badgeText]", "#ffffff");
await openSec("hero");
await page.fill("[data-testid=color-heroOverlayColor]", "#3a1200");
await page.click("[data-testid=save]");
await page.waitForSelector(".toast >> text=Saved locally");
await page.goto(BASE + "#/s/apex-mechs", { waitUntil: "networkidle" });
await page.reload({ waitUntil: "networkidle" }); // fresh document: theme comes from saved storage
await page.waitForSelector(".sp-root > .sp-bg-layer");
const portalBg = await page.$eval(".sp-root > .sp-bg-layer", (el) => el.style.background);
const pVars = await page.$eval(".sp-root", (el) => [el.dataset.bg, el.dataset.noise, getComputedStyle(el).getPropertyValue("--sp-heading").trim(), getComputedStyle(el).getPropertyValue("--sp-reward").trim()].join(" "));
check("branded portal renders saved mesh bg + noise + colors", (portalBg.match(/radial-gradient/g) || []).length === 3 && pVars === "mesh on #fff1c9 #ffd23f", pVars);
check("portal heading color", (await cs(".sp-title", "color")) === "rgb(255, 241, 201)");
await page.click("[data-testid=demo-wallet]");
await page.waitForSelector("[data-testid=nft]");
check("portal reward + badge colors", (await cs(".sp-pending", "color")) === "rgb(255, 210, 63)" && (await cs(".sp-mult", "backgroundColor")) === "rgb(255, 45, 85)");
await page.click("[data-testid=tab-wallet]");
await page.click("[data-testid=select-all]");
await page.click("[data-testid=stake]");
await page.waitForSelector("[data-testid=tab-staked].on");
await page.click("[data-testid=ff]");
await page.waitForTimeout(3300);
await page.evaluate(() => window.scrollTo(0, 0));
await page.screenshot({ path: OUT + "staking-portal.png", fullPage: true });

// ---------------------------------------------------------------- 5. click-to-edit in the studio preview
await page.goto(BASE + "#/admin/cyber-ronin", { waitUntil: "networkidle" });
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector(pv + " .sp-title");
const clearToasts = () => page.evaluate(() => document.querySelectorAll(".toast").forEach((t) => t.remove()));
const active = () => page.evaluate(() => { const a = document.activeElement; return a ? (a.dataset.testid || a.closest("[data-testid]")?.dataset.testid || a.className) : ""; });
const selText = () => page.textContent("[data-testid=selected-section]");
check("Edit mode is the default", (await page.getAttribute("[data-testid=mode-edit]", "aria-pressed")) === "true" && (await page.$eval(pv, (el) => el.classList.contains("sp-editing"))));
const allSecs = ["hero", "logo", "name", "tagline", "socials", "pills", "stats", "wallet", "rewards", "buttons", "nfts", "badges", "background", "footer"];
const pinSecs = await page.$$eval(pv + " .sp-pencil", (els) => [...new Set(els.map((e) => e.dataset.pencil))]);
check("pencil icons on every editable section", allSecs.every((s) => pinSecs.includes(s)), (await page.locator(pv + " .sp-pencil").count()) + " pencils · missing: " + allSecs.filter((s) => !pinSecs.includes(s)).join(","));
check("pencils are labelled buttons (a11y)", await page.$$eval(pv + " .sp-pencil", (els) => els.every((e) => e.getAttribute("role") === "button" && e.tabIndex === 0 && /^Edit /.test(e.getAttribute("aria-label") || ""))));

await page.hover(pv + " .sp-stat >> nth=1");
const hov = await page.$eval(pv, (r) => { const h = r.querySelector(".sp-hovered"); return [h?.dataset.edit, r.querySelector(".sp-edit-hover")?.textContent, h ? getComputedStyle(h).outlineStyle : ""].join("|"); });
check("hover outlines a section + shows its label", hov === "stats|Stats cards|dashed", hov);

await page.click(pv + " .sp-stat >> nth=2 >> .sp-stat-value");
await waitFor(() => document.activeElement?.dataset.testid === "label-statRate");
check("click stats card → Brand tab, Labels group open, field focused, cards highlighted",
  (await page.getAttribute("[data-testid=tab-brand]", "class")).includes("on") && (await page.$eval('details[data-sec="labels"]', (d) => d.open)) && (await page.locator(pv + " .sp-stat.sp-selected").count()) === 4 && (await selText()).includes("Stats cards"));

const pend0 = Number(await page.textContent(pv + ' [data-pending="total"]'));
await page.click(pv + " [data-testid=claim]");
await waitFor(() => document.activeElement?.dataset.testid === "color-buttonPrimaryBg");
const pend1 = Number(await page.textContent(pv + ' [data-pending="total"]'));
check("Edit mode: clicking Claim selects button styling instead of claiming", pend1 >= pend0 && pend0 > 0 && (await page.locator(".toast >> text=Claimed").count()) === 0 && (await page.$eval('details[data-sec="buttons"]', (d) => d.open)), pend0.toFixed(3) + " → " + pend1.toFixed(3));

const routes = [
  ["rewards", pv + " .sp-rewards .sp-pending", "color-rewardColor", "Rewards panel"],
  ["pills", pv + " .sp-badges .sp-badge >> nth=1", "color-pillBg", "Status pills"],
  ["badges", pv + " [data-testid=mult] >> nth=0", "color-badgeBg", "Multiplier badges"],
  ["nfts", pv + " [data-testid=nft] >> nth=0 >> .sp-nft-meta", "card-style", "NFT cards"],
  ["wallet", pv + " .sp-wallet-id", "color-surface", "Wallet bar"],
  ["socials", pv + " .sp-socials", "social-x", "Social links"],
  ["footer", pv + " .sp-footer > span >> nth=0", "label-footerNote", "Footer"],
  ["hero", pv + " .sp-hero-overlay", "banner-url", "Hero banner"],
];
for (const [sec, sel, focusId, label] of routes) {
  await page.locator(sel).click({ position: sec === "hero" ? { x: 420, y: 40 } : undefined, force: sec === "hero" });
  await waitFor((id) => (document.activeElement?.dataset.testid || document.activeElement?.closest("[data-testid]")?.dataset.testid) === id, focusId).catch(() => {});
  check("click " + sec + " → its controls open + focused", (await active()) === focusId && (await selText()).includes(label) && (await page.locator(pv + ' .sp-selected[data-edit="' + sec + '"]').count()) >= 1, await active());
}
const gap = await page.$eval(pv + " .sp-stats", (el) => { const r = el.getBoundingClientRect(); return { x: r.left - 10, y: r.top + 30 }; });
await page.mouse.click(gap.x, gap.y);
await waitFor(() => document.activeElement?.closest("[data-testid=bg-style]"));
check("click empty background → Page Background controls", (await selText()).includes("Page background") && (await page.$eval(pv, (r) => r.classList.contains("sp-bg-selected"))));

// keyboard: Tab-focusable pencil + Enter
await page.focus(pv + " [data-testid=pencil-stats]");
await page.keyboard.press("Enter");
await waitFor(() => document.activeElement?.dataset.testid === "label-statRate");
check("keyboard: focus a pencil + Enter selects the section", (await selText()).includes("Stats cards"));

// inline name / tagline / label editing on the preview
await page.click(pv + " .sp-title");
await waitFor((s) => { const a = document.activeElement; return a?.classList.contains("sp-title") && a.isContentEditable && a.closest(s); }, pv);
await page.keyboard.type("Neon Ronin");
const midName = await page.inputValue("[data-testid=name]");
await page.keyboard.press("Enter");
await waitFor((s) => document.querySelector(s + " .sp-title")?.textContent === "Neon Ronin" && !document.querySelector(s + " .sp-title").isContentEditable, pv);
check("inline rename on the preview (live sync to sidebar + header)", midName === "Neon Ronin" && (await page.textContent(".st-title-name")) === "Neon Ronin" && (await page.inputValue("[data-testid=name]")) === "Neon Ronin");
const tag0 = await page.$eval(pv + " .sp-tagline", (el) => el.textContent);
await page.click(pv + " .sp-tagline");
await page.keyboard.type("zzz");
await page.keyboard.press("Escape");
await waitFor(([s, t]) => document.querySelector(s + " .sp-tagline")?.textContent === t, [pv, tag0]);
check("Esc cancels an inline edit", true);
await page.focus(pv + " [data-testid=pencil-tagline]");
await page.keyboard.press("Enter");
await waitFor((s) => document.activeElement?.classList.contains("sp-tagline") && document.activeElement.closest(s), pv);
await page.keyboard.type("Stake a Ronin, earn SHARD every second.");
await page.keyboard.press("Enter");
await waitFor((s) => document.querySelector(s + " .sp-tagline")?.textContent === "Stake a Ronin, earn SHARD every second.", pv);
check("tagline pencil (keyboard) → inline edit", (await page.inputValue("[data-testid=tagline]")) === "Stake a Ronin, earn SHARD every second.");
await page.click(pv + " .sp-stat-label >> nth=0");
await page.keyboard.type("Emission");
await page.keyboard.press("Enter");
await waitFor((s) => document.querySelector(s + " .sp-stat-label")?.textContent === "Emission", pv);
check("inline label edit (stat card) syncs to Labels field", (await page.inputValue("[data-testid=label-statRate]")) === "Emission");
await page.click(pv + " .sp-rewards .sp-stat-label");
await page.keyboard.type("Your SHARD");
await page.keyboard.press("Enter");
await waitFor((s) => document.querySelector(s + " .sp-rewards .sp-stat-label")?.textContent === "Your SHARD", pv);
check("inline rewards heading edit", true);
await page.click(pv + " [data-testid=claim]");
await page.fill("[data-testid=label-claimButton]", "Collect SHARD");
await waitFor((s) => document.querySelector(s + " [data-testid=claim]")?.textContent === "Collect SHARD", pv);
check("primary button label editable (Buttons group)", true);

// logo editor: fallback letters, remove, upload (client-side resize/compress), bad URL, shape, Esc
await page.click(pv + " .sp-logo");
await page.waitForSelector("[data-testid=logo-editor]");
check("click logo → logo editor dialog, focus inside", (await active()) === "logo-upload" && (await page.getAttribute("[data-testid=logo-editor]", "role")) === "dialog");
await page.fill("[data-testid=logo-letters]", "NR");
await waitFor((s) => decodeURIComponent(document.querySelector(s + " .sp-logo").src).includes(">NR<"), pv);
check("fallback letters update the monogram", true);
const logoBefore = await page.$eval(pv + " .sp-logo", (i) => i.src);
await page.fill("[data-testid=logo-url-input]", "http://insecure.test/logo.png");
await page.click("[data-testid=logo-url-apply]");
check("non-https logo URL rejected safely", (await page.getAttribute("[data-testid=logo-status]", "data-kind")) === "err" && (await page.$eval(pv + " .sp-logo", (i) => i.src)) === logoBefore);
await page.fill("[data-testid=logo-url-input]", "");
const bigPng = await page.evaluate(() => {
  const c = document.createElement("canvas"); c.width = 1200; c.height = 1200;
  const x = c.getContext("2d");
  const g = x.createLinearGradient(0, 0, 1200, 1200); g.addColorStop(0, "#ff2e88"); g.addColorStop(1, "#00e5ff");
  x.fillStyle = g; x.fillRect(0, 0, 1200, 1200);
  for (let i = 0; i < 400; i++) { x.fillStyle = "hsla(" + ((i * 37) % 360) + ",90%,60%,0.35)"; x.fillRect((i * 97) % 1200, (i * 53) % 1200, 60, 60); }
  x.fillStyle = "#0b0b18"; x.beginPath(); x.arc(600, 600, 380, 0, Math.PI * 2); x.fill();
  x.strokeStyle = "#00e5ff"; x.lineWidth = 26; x.stroke();
  x.fillStyle = "#ffffff"; x.font = "bold 420px Arial"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText("R", 600, 630);
  return c.toDataURL("image/png").split(",")[1];
});
await page.setInputFiles("[data-testid=logo-file]", { name: "ronin-logo.png", mimeType: "image/png", buffer: Buffer.from(bigPng, "base64") });
await page.waitForSelector("[data-testid=logo-status] >> text=Uploaded");
const lg = await page.$eval(pv + " .sp-logo", (img) => ({ head: img.src.slice(0, 23), len: img.src.length, w: img.naturalWidth }));
check("upload → resized + compressed client-side (WebP ≤256px, under limit)", lg.head === "data:image/webp;base64," && lg.len < 100000 && lg.w <= 256 && lg.w > 0, "source " + Math.round((bigPng.length * 3) / 4 / 1024) + " KB → " + Math.round((lg.len * 3) / 4 / 1024) + " KB, " + lg.w + "px");
await page.click('[data-testid=logo-shape-pop] [data-value="circle"]');
await waitFor((s) => document.querySelector(s).dataset.logoShape === "circle", pv);
check("logo shape → circle", (await page.$eval(pv + " .sp-logo", (i) => getComputedStyle(i).borderRadius)) === "50%");
check("sidebar Logo group stays in sync", (await page.inputValue("[data-testid=logo-text]")) === "NR" && (await page.$eval(".st-logo-thumb", (i) => i.dataset.shape)) === "circle");
await clearToasts();
await page.waitForTimeout(300);
await page.screenshot({ path: OUT + "edit-logo-name.png" });
await page.keyboard.press("Escape");
await waitFor(() => !document.querySelector("[data-testid=logo-editor]"));
check("Esc closes the logo editor", true);

// Interact mode: no edit chrome, buttons act normally
await page.click("[data-testid=mode-interact]");
check("Interact mode hides pencils", (await page.locator(pv + " .sp-pencil").count()) === 0 && !(await page.$eval(pv, (el) => el.classList.contains("sp-editing"))));
await page.click(pv + " [data-testid=ff]");
await page.click(pv + " [data-testid=claim]");
await page.waitForSelector(".toast-ok >> text=Claimed");
check("Interact mode: Claim works inside the preview", true);
await page.click("[data-testid=mode-edit]");

// mobile preview: pencils visible + tap to select
await page.click(".st-preview-bar >> text=Mobile");
await page.waitForTimeout(200);
await page.locator(pv + " [data-testid=nft] >> nth=0").click();
await waitFor(() => document.querySelector("[data-testid=selected-section]")?.textContent.includes("NFT cards"));
check("mobile preview: pencils shown + tap selects", (await page.locator(pv + " .sp-pencil").count()) >= 12);
await page.click(".st-preview-bar >> text=Desktop");

// click-to-edit screenshot: pencils + selected rewards panel with its controls open
await clearToasts();
await page.waitForTimeout(3200);
await clearToasts();
await page.click(pv + " .sp-rewards .sp-muted");
await waitFor(() => document.activeElement?.dataset.testid === "color-rewardColor");
await page.$eval(".preview-frame", (f) => (f.scrollTop = 0));
await page.hover(pv + " .sp-stat >> nth=0");
await page.waitForTimeout(350);
await clearToasts();
await page.screenshot({ path: OUT + "click-to-edit.png" });

// save → public portal shows labels/name/logo, with no edit UI at all
await page.click("[data-testid=save]");
await page.waitForSelector(".toast >> text=Saved locally");
await page.goto(BASE + "#/s/cyber-ronin", { waitUntil: "networkidle" });
await page.reload({ waitUntil: "networkidle" });
await page.waitForSelector(".sp-root .sp-title");
const pub = await page.$eval(".sp-root", (r) => ({
  title: r.querySelector(".sp-title").textContent,
  tagline: r.querySelector(".sp-tagline").textContent,
  stat: r.querySelector(".sp-stat-label").textContent,
  logo: r.querySelector(".sp-logo").src.slice(0, 15),
  shape: r.dataset.logoShape,
  edit: r.querySelectorAll("[data-edit], .sp-pencil, .sp-bg-pin").length,
  editing: r.classList.contains("sp-editing"),
}));
check("public portal renders saved name/tagline/label/logo", pub.title === "Neon Ronin" && pub.tagline.startsWith("Stake a Ronin") && pub.stat === "Emission" && pub.logo === "data:image/webp" && pub.shape === "circle", JSON.stringify(pub));
check("public portal has no edit UI", pub.edit === 0 && !pub.editing);
if (await page.$("[data-testid=demo-wallet]")) await page.click("[data-testid=demo-wallet]");
await page.waitForSelector("[data-testid=claim]");
check("public portal uses custom button + rewards labels", (await page.textContent("[data-testid=claim]")) === "Collect SHARD" && (await page.textContent(".sp-rewards .sp-stat-label")) === "Your SHARD");
await page.click("[data-testid=claim]");
await page.waitForSelector(".toast-ok >> text=Claimed");
check("public portal buttons act normally", true);

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log("\n" + (results.length - failed.length) + "/" + results.length + " checks passed; console/page errors: " + errors.length);
for (const e of errors) console.log("  " + e);
process.exit(failed.length || errors.length ? 1 : 0);
