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
await page.locator(pv + " [data-testid=tab-wallet]").click();
await page.locator(pv + " [data-testid=nft]").first().click();
await page.locator(pv + " [data-testid=stake]").click();
check("preview is interactive (stake in preview)", (await page.locator(pv + " [data-testid=tab-staked].on").count()) === 1);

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

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log("\n" + (results.length - failed.length) + "/" + results.length + " checks passed; console/page errors: " + errors.length);
for (const e of errors) console.log("  " + e);
process.exit(failed.length || errors.length ? 1 : 0);
