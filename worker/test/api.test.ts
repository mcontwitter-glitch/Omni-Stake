// Run: npm test  (Node 22+ native TS type stripping)
import { test } from "node:test";
import assert from "node:assert/strict";
import { privateKeyToAccount } from "viem/accounts";
import worker, { authMessage, base58Decode } from "../src/index.ts";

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
  const r = await call(dev, "GET", "/api/projects/lil-foots");
  assert.equal(r.status, 200);
  assert.equal((await r.json()).project.name, "Lil Foots");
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
  const other = await call(prod, "PUT", "/api/projects/lil-foots/theme", { primary: "#00ff00" }, await sign("theme", "lil-foots"));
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
