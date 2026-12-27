// Run: npm test  (Node 22+ native TS type stripping)
import { test } from "node:test";
import assert from "node:assert/strict";
import { privateKeyToAccount } from "viem/accounts";
import worker, { authMessage, base58Decode } from "../src/index.ts";
import { contrastRatio, labelFor, LABEL_DEFAULTS, MAX_DATA_URL, normalizeThemeInput, randomPalette, resolveTheme, themeFromPreset, validateTheme, PRESETS } from "../../shared/schema.ts";

const dev = { DEV_MODE: "true" };
const prod = {};
const call = (env: object, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  worker.fetch(
    new Request("http://local" + path, {
      method,
      headers: { "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env as never,
  );

test("lists seeded projects with chain filter", async () => {
  const all = await (await call(dev, "GET", "/api/projects")).json();
  assert.ok(all.projects.length >= 2);
  const sol = await (await call(dev, "GET", "/api/projects?chain=solana")).json();
  assert.ok(sol.projects.every((p: { chain: string }) => p.chain === "solana"));
  const evm = await (await call(dev, "GET", "/api/projects?chain=evm")).json();
  assert.ok(evm.projects.some((p: { chain: string }) => p.chain === "apechain"));
});

test("gets a project + theme, 404s unknown", async () => {
  const r = await call(dev, "GET", "/api/projects/apex-mechs");
  assert.equal(r.status, 200);
  assert.equal((await r.json()).project.name, "Apex Mechs");
  assert.equal((await call(dev, "GET", "/api/projects/nope")).status, 404);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), "*");
});

test("CORS preflight", async () => {
  const r = await call(dev, "OPTIONS", "/api/projects");
  assert.equal(r.status, 204);
  assert.match(r.headers.get("Access-Control-Allow-Headers") ?? "", /X-Wallet-Signature/);
});

test("dev mode create + theme update + validation", async () => {
  const r = await call(dev, "POST", "/api/projects", { slug: "test-pool", name: "Test", chain: "base", collectionAddress: "0x" + "1".repeat(40) });
  assert.equal(r.status, 201);
  assert.equal((await call(dev, "POST", "/api/projects", { slug: "test-pool", name: "Test", chain: "base" })).status, 409);
  const bad = await call(dev, "PUT", "/api/projects/test-pool/theme", { primary: "red" });
  assert.equal(bad.status, 422);
  const ok = await call(dev, "PUT", "/api/projects/test-pool/theme", { primary: "#ff0000", radius: 20 });
  assert.equal((await ok.json()).project.theme.primary, "#ff0000");
  assert.equal((await call(dev, "POST", "/api/projects", { slug: "x", name: "X", chain: "base", stakingMode: "freeze" })).status, 422);
});

test("prod requires signatures; EVM personal_sign is verified and owner-gated", async () => {
  const unsigned = await call(prod, "POST", "/api/projects", { slug: "signed-pool", name: "Signed", chain: "apechain" });
  assert.equal(unsigned.status, 401);

  const acct = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
  const sign = async (action: string, slug: string) => {
    const ts = new Date().toISOString();
    return {
      "X-Wallet-Chain": "evm",
      "X-Wallet-Address": acct.address,
      "X-Wallet-Timestamp": ts,
      "X-Wallet-Signature": await acct.signMessage({ message: authMessage(action, slug, ts) }),
    };
  };
  const created = await call(prod, "POST", "/api/projects", { slug: "signed-pool", name: "Signed", chain: "apechain" }, await sign("create", "signed-pool"));
  assert.equal(created.status, 201);
  assert.equal((await created.json()).project.owner, acct.address.toLowerCase());

  const upd = await call(prod, "PUT", "/api/projects/signed-pool/theme", { primary: "#00ff00" }, await sign("theme", "signed-pool"));
  assert.equal(upd.status, 200);
  // replaying a signature for a different action fails
  const replay = await call(prod, "PUT", "/api/projects/signed-pool/theme", { primary: "#00ff00" }, await sign("create", "signed-pool"));
  assert.equal(replay.status, 401);
  // a different (valid) signer is not the owner
  const other = await call(prod, "PUT", "/api/projects/apex-mechs/theme", { primary: "#00ff00" }, await sign("theme", "apex-mechs"));
  assert.equal(other.status, 403);
});

test("Solana ed25519 signature verification", async () => {
  const kp = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const enc = (b: Uint8Array) => {
    let n = BigInt("0x" + Buffer.from(b).toString("hex"));
    let s = "";
    while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
    for (const x of b) { if (x !== 0) break; s = "1" + s; }
    return s;
  };
  const address = enc(raw);
  assert.deepEqual(base58Decode(address), raw);
  const ts = new Date().toISOString();
  const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", kp.privateKey, new TextEncoder().encode(authMessage("create", "sol-signed", ts))));
  const r = await call(prod, "POST", "/api/projects", { slug: "sol-signed", name: "Sol", chain: "solana" }, {
    "X-Wallet-Chain": "solana", "X-Wallet-Address": address, "X-Wallet-Timestamp": ts, "X-Wallet-Signature": enc(sig),
  });
  assert.equal(r.status, 201);
  const p = (await r.json()).project;
  assert.equal(p.owner, address);
  assert.equal(p.stakingMode, "freeze");
});

test("extended theme fields persist, validate, and alias keys normalise", async () => {
  await call(dev, "POST", "/api/projects", { slug: "rich-theme", name: "Rich", chain: "solana" });
  const ok = await call(dev, "PUT", "/api/projects/rich-theme/theme", {
    bgStyle: "mesh", meshColor1: "#FF0000", meshIntensity: 70, bgGradientAngle: 270, bgGradientMidEnabled: true,
    buttonPrimaryBg: "#112233", buttonPrimaryText: "#ffffff", buttonStyle: "outline", rewardColor: "#00ff88",
    badgeBg: "#ffcc00", badgeText: "#000000", pillBg: "#222222", pillText: "#eeeeee", headingColor: "#fafafa",
    noiseEnabled: true, noiseOpacity: 20, bgImageFit: "repeat", bgImageBlur: 8, bgOverlayOpacity: 40,
    surfaceOpacity: 80, glassBlur: 12, dangerColor: "#ff0044", bgColor: "#010203", evil: "<script>",
  });
  assert.equal(ok.status, 200);
  const th = (await ok.json()).project.theme;
  assert.equal(th.meshColor1, "#ff0000"); // lowercased
  assert.equal(th.bg, "#010203"); // alias bgColor -> bg
  assert.equal(th.buttonStyle, "outline");
  assert.equal(th.evil, undefined); // unknown keys dropped
  const stored = await (await call(dev, "GET", "/api/projects/rich-theme/theme")).json();
  assert.equal(stored.theme.rewardColor, "#00ff88");

  for (const bad of [{ bgStyle: "plaid" }, { meshIntensity: 150 }, { gridSize: 10 }, { surfaceOpacity: 20 }, { buttonStyle: "neon" }, { badgeBg: "yellow" }, { noiseEnabled: "yes" }, { bgImageFit: "stretch" }]) {
    const r = await call(dev, "PUT", "/api/projects/rich-theme/theme", bad);
    assert.equal(r.status, 422, JSON.stringify(bad));
  }
});

test("legacy v1 theme JSON still validates and resolves with defaults", () => {
  const legacy = { preset: "x", bg: "#07070f", surface: "#12122a", primary: "#7c5cff", secondary: "#00e5ff", text: "#eef0ff", muted: "#8b8fb5", font: "Inter", radius: 12, cardStyle: "glass", bgStyle: "gradient", bgImage: "", heroHeight: 260, heroOverlay: 0.4, logoUrl: "", bannerUrl: "", customCss: "" } as const;
  assert.deepEqual(validateTheme(legacy), []);
  const r = resolveTheme({ ...legacy });
  assert.equal(r.buttonPrimaryBg, "#7c5cff");
  assert.equal(r.surfaceOpacity, 62);
  assert.equal(r.meshIntensity, 45);
  assert.deepEqual(validateTheme(r), []);
});

test("9 presets, randomizer and contrast helper are sane", () => {
  assert.equal(Object.keys(PRESETS).length, 9);
  for (const id of Object.keys(PRESETS)) assert.deepEqual(validateTheme(resolveTheme(themeFromPreset(id))), [], id);
  for (let i = 0; i < 25; i++) {
    const t = resolveTheme({ ...themeFromPreset("midnight-neon"), ...randomPalette(i / 25 + 0.01) });
    assert.deepEqual(validateTheme(t), []);
    assert.ok(contrastRatio(t.text, t.bg) >= 4.5, "text contrast " + i);
  }
  assert.ok(Math.abs(contrastRatio("#000000", "#ffffff") - 21) < 0.01);
  assert.deepEqual(normalizeThemeInput({ surfaceColor: "#ABCDEF", nope: 1 }), { surface: "#abcdef" });
});

test("labels: optional overrides persist, normalise, validate; old projects get defaults", async () => {
  const create = await call(dev, "POST", "/api/projects", {
    slug: "label-pool", name: "Label Pool", chain: "base",
    labels: { statRate: "  Emission   per day ", claimButton: "Collect", bogus: "x", rewardsTitle: "   " },
  });
  assert.equal(create.status, 201);
  const p = (await create.json()).project;
  assert.deepEqual(p.labels, { statRate: "Emission per day", claimButton: "Collect" }, "trimmed, unknown + blank dropped");
  assert.equal(labelFor(p, "statRate"), "Emission per day");
  assert.equal(labelFor(p, "rewardsTitle"), LABEL_DEFAULTS.rewardsTitle);
  assert.equal(labelFor({ stakingMode: "vault" }, "footerNote"), "Emergency unstake always available");
  const upd = await call(dev, "PUT", "/api/projects/label-pool", { labels: { stakeButton: "Deploy", footerNote: "Built on OmniStake" } });
  assert.equal(upd.status, 200);
  const got = (await (await call(dev, "GET", "/api/projects/label-pool")).json()).project;
  assert.equal(got.labels.stakeButton, "Deploy");
  assert.equal(labelFor(got, "footerNote"), "Built on OmniStake");
  for (const bad of [{ labels: { claimButton: "x".repeat(41) } }, { labels: { claimButton: 5 } }, { labels: { claimButton: "<b>hi</b>" } }, { labels: "nope" }, { labels: [1] }]) {
    const r = await call(dev, "PUT", "/api/projects/label-pool", bad);
    assert.equal(r.status, 422, JSON.stringify(bad));
  }
  const seeded = (await (await call(dev, "GET", "/api/projects/cyber-ronin")).json()).project;
  assert.equal(seeded.labels, undefined);
  assert.equal(labelFor(seeded, "statPool"), "Reward Pool");
});

test("logo: uploaded data URL + fallback letters/shape validated, size-capped, persisted", async () => {
  await call(dev, "POST", "/api/projects", { slug: "logo-pool", name: "Logo Pool", chain: "solana" });
  const png = "data:image/webp;base64," + "A".repeat(40_000);
  const ok = await call(dev, "PUT", "/api/projects/logo-pool/theme", { logoUrl: png, logoText: "LP", logoShape: "circle", logoHidden: false });
  assert.equal(ok.status, 200);
  const th = (await (await call(dev, "GET", "/api/projects/logo-pool/theme")).json()).theme;
  assert.equal(th.logoUrl.length, png.length);
  assert.equal(th.logoShape, "circle");
  assert.equal(th.logoText, "LP");
  const bads = [
    { logoUrl: "data:image/webp;base64," + "A".repeat(MAX_DATA_URL) }, // too large
    { logoUrl: "data:image/svg+xml,<svg onload=alert(1)>" }, // svg uploads not allowed for logos
    { logoUrl: "data:image/png;base64,not base64!" },
    { logoUrl: "javascript:alert(1)" },
    { logoUrl: "https://x.test/a b.png" },
    { logoText: "ABCD" },
    { logoText: "<x" },
    { logoShape: "star" },
    { logoHidden: "yes" },
  ];
  for (const bad of bads) assert.equal((await call(dev, "PUT", "/api/projects/logo-pool/theme", bad)).status, 422, JSON.stringify(bad).slice(0, 60));
  // whole-body cap still applies
  const huge = await call(dev, "PUT", "/api/projects/logo-pool/theme", { customCss: "x".repeat(600_000) });
  assert.equal(huge.status, 400);
});
