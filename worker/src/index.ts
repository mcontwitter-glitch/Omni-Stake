/// <reference types="@cloudflare/workers-types" />
// OmniStake API - Cloudflare Worker
//   GET  /api/health
//   GET  /api/projects?chain=solana|evm|<chainId>
//   GET  /api/projects/:slug
//   POST /api/projects                 (wallet-signature auth; DEV_MODE bypass)
//   PUT  /api/projects/:slug           (owner/admin only)
//   PUT  /api/projects/:slug/theme     (owner/admin only)

import { verifyMessage } from "viem";
import {
  SEED_PROJECTS,
  chainType,
  validateProject,
  validateTheme,
  authMessage,
  normalizeThemeInput,
  normalizeLabels,
  themeFromPreset,
  type Project,
  type Theme,
} from "../../shared/schema.ts";

export interface Env {
  STAKING_KV?: KVNamespace;
  DEV_MODE?: string; // "true" => skip signature checks (local preview only)
  ADMIN_ADDRESSES?: string; // comma-separated platform admins (EVM lowercase / Solana base58)
  ALLOWED_ORIGINS?: string; // comma-separated, or "*"
}

// ---------------------------------------------------------------- storage (KV with in-memory fallback)

interface Store {
  get(slug: string): Promise<Project | null>;
  put(p: Project): Promise<void>;
  list(): Promise<Project[]>;
}

const memory = new Map<string, Project>();
function seedMemory() {
  if (memory.size === 0) for (const p of SEED_PROJECTS) memory.set(p.slug, structuredClone(p));
}

function memoryStore(): Store {
  seedMemory();
  return {
    async get(slug) {
      const p = memory.get(slug);
      return p ? structuredClone(p) : null;
    },
    async put(p) {
      memory.set(p.slug, structuredClone(p));
    },
    async list() {
      return [...memory.values()].map((p) => structuredClone(p));
    },
  };
}

const INDEX_KEY = "projects:index";
function kvStore(kv: KVNamespace): Store {
  const key = (s: string) => "project:" + s;
  async function index(): Promise<string[]> {
    const idx = await kv.get<string[]>(INDEX_KEY, "json");
    if (idx) return idx;
    // first boot: seed demo pools
    for (const p of SEED_PROJECTS) await kv.put(key(p.slug), JSON.stringify(p));
    const slugs = SEED_PROJECTS.map((p) => p.slug);
    await kv.put(INDEX_KEY, JSON.stringify(slugs));
    return slugs;
  }
  return {
    async get(slug) {
      await index();
      return kv.get<Project>(key(slug), "json");
    },
    async put(p) {
      const idx = await index();
      await kv.put(key(p.slug), JSON.stringify(p));
      if (!idx.includes(p.slug)) await kv.put(INDEX_KEY, JSON.stringify([...idx, p.slug]));
    },
    async list() {
      const idx = await index();
      const all = await Promise.all(idx.map((s) => kv.get<Project>(key(s), "json")));
      return all.filter((p): p is Project => !!p);
    },
  };
}

export function storeFor(env: Env): Store {
  return env.STAKING_KV ? kvStore(env.STAKING_KV) : memoryStore();
}

// ---------------------------------------------------------------- auth

export interface AuthResult {
  ok: boolean;
  address?: string;
  dev?: boolean;
  error?: string;
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58Decode(s: string): Uint8Array {
  const bytes: number[] = [0];
  for (const ch of s) {
    const v = B58.indexOf(ch);
    if (v < 0) throw new Error("bad base58");
    let carry = v;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (const ch of s) {
    if (ch !== "1") break;
    bytes.push(0);
  }
  return new Uint8Array(bytes.reverse());
}

function b64ToBytes(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export { authMessage };

const MAX_SKEW_MS = 10 * 60 * 1000;

/**
 * Wallet-signature auth hook. Headers:
 *   X-Wallet-Chain: evm | solana
 *   X-Wallet-Address: 0x... | base58 pubkey
 *   X-Wallet-Timestamp: ISO-8601 (must be within 10 minutes)
 *   X-Wallet-Signature: 0x-hex (EIP-191 personal_sign) | base58/base64 ed25519 signature
 * The signed message is authMessage(action, slug, timestamp).
 */
export async function verifyAuth(req: Request, env: Env, action: string, slug: string): Promise<AuthResult> {
  const chain = req.headers.get("X-Wallet-Chain");
  const address = req.headers.get("X-Wallet-Address");
  const ts = req.headers.get("X-Wallet-Timestamp");
  const sig = req.headers.get("X-Wallet-Signature");
  if (!chain || !address || !ts || !sig) {
    if (env.DEV_MODE === "true") return { ok: true, dev: true, address: address ?? undefined };
    return { ok: false, error: "missing wallet signature headers" };
  }
  const t = Date.parse(ts);
  if (!Number.isFinite(t) || Math.abs(Date.now() - t) > MAX_SKEW_MS) return { ok: false, error: "stale or invalid timestamp" };
  const message = authMessage(action, slug, ts);
  try {
    if (chain === "evm") {
      const valid = await verifyMessage({ address: address as `0x${string}`, message, signature: sig as `0x${string}` });
      return valid ? { ok: true, address: address.toLowerCase() } : { ok: false, error: "bad signature" };
    }
    if (chain === "solana") {
      const pub = base58Decode(address);
      const sigBytes = /^[1-9A-HJ-NP-Za-km-z]+$/.test(sig) ? base58Decode(sig) : b64ToBytes(sig);
      if (pub.length !== 32 || sigBytes.length !== 64) return { ok: false, error: "bad key/signature length" };
      const key = await crypto.subtle.importKey("raw", pub, { name: "Ed25519" }, false, ["verify"]);
      const valid = await crypto.subtle.verify("Ed25519", key, sigBytes, new TextEncoder().encode(message));
      return valid ? { ok: true, address } : { ok: false, error: "bad signature" };
    }
  } catch (e) {
    return { ok: false, error: "signature verification failed: " + (e as Error).message };
  }
  return { ok: false, error: "unsupported X-Wallet-Chain" };
}

function canEdit(auth: AuthResult, env: Env, p: Project): boolean {
  if (auth.dev) return true;
  const admins = (env.ADMIN_ADDRESSES ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const who = (auth.address ?? "").toLowerCase();
  if (admins.includes(who)) return true;
  return !!p.owner && p.owner.toLowerCase() === who;
}

// ---------------------------------------------------------------- http helpers

function cors(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get("Origin") ?? "*";
  const allowed = (env.ALLOWED_ORIGINS ?? "*").split(",").map((s) => s.trim());
  const allow = allowed.includes("*") ? "*" : allowed.includes(origin) ? origin : allowed[0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type,X-Wallet-Chain,X-Wallet-Address,X-Wallet-Timestamp,X-Wallet-Signature",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function json(req: Request, env: Env, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...cors(req, env) },
  });
}

async function readJson<T>(req: Request): Promise<T | null> {
  try {
    const text = await req.text();
    if (text.length > 512_000) return null; // theme may carry inline images (each capped by MAX_DATA_URL)
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function publicView(p: Project) {
  return p; // nothing secret is stored; owner address is public on-chain anyway
}

// ---------------------------------------------------------------- router

export async function handle(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req, env) });
  const store = storeFor(env);

  if (path === "/api/health") return json(req, env, { ok: true, storage: env.STAKING_KV ? "kv" : "memory", dev: env.DEV_MODE === "true" });

  if (path === "/api/projects" && req.method === "GET") {
    const chain = url.searchParams.get("chain");
    let list = await store.list();
    if (chain === "solana" || chain === "evm") list = list.filter((p) => chainType(p.chain) === chain);
    else if (chain) list = list.filter((p) => p.chain === chain);
    list.sort((a, b) => b.stats.staked - a.stats.staked);
    return json(req, env, { projects: list.map(publicView) });
  }

  if (path === "/api/projects" && req.method === "POST") {
    const body = await readJson<Partial<Project>>(req);
    if (!body) return json(req, env, { error: "invalid JSON" }, 400);
    // unknown theme keys are dropped, aliases (bgColor, surfaceColor, …) mapped, missing base fields defaulted
    body.theme = { ...themeFromPreset("midnight-neon"), ...normalizeThemeInput(body.theme) } as Theme;
    if (body.labels && typeof body.labels === "object" && !Array.isArray(body.labels)) body.labels = normalizeLabels(body.labels);
    const errors = validateProject(body);
    if (errors.length) return json(req, env, { error: "validation failed", errors }, 422);
    const auth = await verifyAuth(req, env, "create", body.slug!);
    if (!auth.ok) return json(req, env, { error: auth.error }, 401);
    if (await store.get(body.slug!)) return json(req, env, { error: "slug already taken" }, 409);
    const ts = new Date().toISOString();
    const p = {
      tagline: "",
      tiers: [],
      socials: {},
      stats: { staked: 0, supply: 0, rewardPool: 0 },
      lockupDays: 0,
      dailyEmission: 0,
      stakingMode: chainType(body.chain!) === "solana" ? "freeze" : "vault",
      collectionAddress: "",
      rewardToken: { symbol: "", address: "", decimals: chainType(body.chain!) === "solana" ? 9 : 18 },
      ...(body as Partial<Project>),
      owner: auth.dev ? body.owner : auth.address,
      demo: false,
      createdAt: ts,
      updatedAt: ts,
    } as Project;
    await store.put(p);
    return json(req, env, { project: p }, 201);
  }

  const m = path.match(/^\/api\/projects\/([a-z0-9-]+)(\/theme)?$/);
  if (m) {
    const slug = m[1];
    const isTheme = !!m[2];
    const existing = await store.get(slug);
    if (req.method === "GET" && !isTheme) {
      return existing ? json(req, env, { project: publicView(existing) }) : json(req, env, { error: "not found" }, 404);
    }
    if (req.method === "GET" && isTheme) {
      return existing ? json(req, env, { theme: existing.theme }) : json(req, env, { error: "not found" }, 404);
    }
    if (req.method === "PUT") {
      if (!existing) return json(req, env, { error: "not found" }, 404);
      const auth = await verifyAuth(req, env, isTheme ? "theme" : "update", slug);
      if (!auth.ok) return json(req, env, { error: auth.error }, 401);
      if (!canEdit(auth, env, existing)) return json(req, env, { error: "not the project owner" }, 403);
      if (isTheme) {
        const raw = await readJson<Record<string, unknown>>(req);
        if (!raw) return json(req, env, { error: "invalid JSON" }, 400);
        const body = normalizeThemeInput(raw);
        const errors = validateTheme(body);
        if (errors.length) return json(req, env, { error: "validation failed", errors }, 422);
        existing.theme = { ...existing.theme, ...body };
      } else {
        const body = await readJson<Partial<Project>>(req);
        if (!body) return json(req, env, { error: "invalid JSON" }, 400);
        if (body.theme) body.theme = { ...existing.theme, ...normalizeThemeInput(body.theme) } as Theme;
        if (body.labels && typeof body.labels === "object" && !Array.isArray(body.labels)) body.labels = normalizeLabels(body.labels);
        const merged = { ...existing, ...body, slug, owner: existing.owner, createdAt: existing.createdAt };
        const errors = validateProject(merged);
        if (errors.length) return json(req, env, { error: "validation failed", errors }, 422);
        Object.assign(existing, merged);
      }
      existing.updatedAt = new Date().toISOString();
      await store.put(existing);
      return json(req, env, { project: existing });
    }
  }

  return json(req, env, { error: "not found" }, 404);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    try {
      return await handle(req, env);
    } catch (e) {
      return json(req, env, { error: "internal error", detail: (e as Error).message }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
