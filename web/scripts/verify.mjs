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
await page.goto(BASE + "#/s/lil-foots", { waitUntil: "networkidle" });
await page.waitForSelector(".sp-root .sp-title");
check("portal title", (await page.textContent(".sp-title")) === "Lil Foots");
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
// lockup: Lil Foots has a 7-day lock — unstake a freshly staked NFT should be blocked
await page.locator("[data-testid=nft]").last().click();
await page.click("[data-testid=unstake]");
await page.waitForSelector(".toast-err >> text=still locked");
check("lockup enforced on unstake", true);
await page.waitForTimeout(3200); // let toasts clear for a clean screenshot
await page.evaluate(() => window.scrollTo(0, 0));
await page.screenshot({ path: OUT + "staking-portal.png", fullPage: true });

// ---------------------------------------------------------------- 3. founder studio
await page.goto(BASE + "#/admin/neon-yetis", { waitUntil: "networkidle" });
await page.waitForSelector("[data-testid=studio] [data-testid=preview] .sp-root .sp-title");
check("studio split-screen renders", (await page.locator(".st-panel").count()) === 1 && (await page.locator(".st-preview .sp-root").count()) === 1);
const pv = "[data-testid=preview] .sp-root";
const before = await cssVar(pv, "--sp-primary");
await page.click("[data-preset=retro-terminal]");
await page.waitForFunction((s) => getComputedStyle(document.querySelector(s)).getPropertyValue("--sp-primary").trim() === "#33ff66", pv);
const after = await cssVar(pv, "--sp-primary");
const bgAttr = await page.$eval(pv, (el) => el.dataset.bg + "/" + el.dataset.card);
const radius = await cssVar(pv, "--sp-radius");
check("preset switch updates live preview", before !== after && after === "#33ff66" && bgAttr === "grid/outlined" && radius === "0px", before + " → " + after + ", " + bgAttr + ", r=" + radius);
const pvFont = await page.$eval(pv, (el) => getComputedStyle(el).fontFamily);
check("preset font applied in preview", pvFont.includes("VT323"), pvFont);
// slider -> preview
await page.click("[data-preset=obsidian-gold]");
await page.locator("[data-testid=radius]").fill("20");
await page.waitForFunction((s) => getComputedStyle(document.querySelector(s)).getPropertyValue("--sp-radius").trim() === "20px", pv);
check("radius slider updates preview", true);
// custom css -> preview
await page.fill("[data-testid=custom-css]", ".sp-title { letter-spacing: 0.04em; }");
await page.waitForFunction((s) => getComputedStyle(document.querySelector(s + " .sp-title")).letterSpacing !== "normal", pv);
check("custom CSS scoped into preview", true);
// brand keystroke -> preview
await page.click("[data-testid=tab-brand]");
await page.fill("[data-testid=name]", "Neon Yetis Club");
await page.waitForFunction((s) => document.querySelector(s + " .sp-title")?.textContent === "Neon Yetis Club", pv);
check("name keystrokes update preview", true);
await page.click("[data-testid=tab-theme]");
await page.evaluate(() => { document.querySelector(".st-body").scrollTop = 0; document.querySelector(".preview-frame").scrollTop = 0; });
await page.waitForTimeout(400);
await page.screenshot({ path: OUT + "founder-studio.png" });
// pool tab -> generated createPool
await page.click("[data-testid=tab-pool]");
const onchain = await page.textContent("[data-testid=onchain]");
check("pool tab generates create_pool summary", (onchain ?? "").includes("create_pool") && (onchain ?? "").includes("30000"), (onchain ?? "").split("\n")[1]);
await page.selectOption("[data-testid=chain]", "apechain");
const onchainEvm = await page.textContent("[data-testid=onchain]");
check("EVM chain switch generates createPool", (onchainEvm ?? "").includes("createPool(") && (onchainEvm ?? "").includes("setTokenMultipliers"));
// demo flow inside preview works too
await page.locator(pv + " [data-testid=tab-wallet]").click();
await page.locator(pv + " [data-testid=nft]").first().click();
await page.locator(pv + " [data-testid=stake]").click();
check("preview is interactive (stake in preview)", (await page.locator(pv + " [data-testid=tab-staked].on").count()) === 1);
// save to localStorage
await page.click("[data-testid=tab-theme]");
await page.click("[data-testid=save]");
await page.waitForSelector(".toast >> text=Saved locally");
const saved = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("bigstaking:projects:v1") || "{}")));
check("save persists project", saved.includes("neon-yetis"), saved.join(","));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log("\n" + (results.length - failed.length) + "/" + results.length + " checks passed; console/page errors: " + errors.length);
for (const e of errors) console.log("  " + e);
process.exit(failed.length || errors.length ? 1 : 0);
