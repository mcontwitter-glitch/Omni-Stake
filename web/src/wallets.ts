// Wallet discovery without vendor SDKs:
//  * EVM: EIP-6963 multi-injected provider discovery (+ legacy window.ethereum fallback)
//  * Solana: Wallet Standard (Solflare, Backpack, and any compliant wallet) + legacy Solflare/Backpack globals
import { authMessage } from "./auth.ts";
import { base58Encode, toHexUtf8 } from "./util.ts";

export interface Eip1193 {
  request(args: { method: string; params?: unknown[] | object }): Promise<unknown>;
  on?(event: string, fn: (...a: unknown[]) => void): void;
}

export interface WalletOption {
  id: string;
  name: string;
  icon?: string;
  installUrl?: string;
  connect(): Promise<ConnectedWallet>;
}

export interface ConnectedWallet {
  kind: "evm" | "solana" | "demo";
  name: string;
  address: string;
  icon?: string;
  evm?: Eip1193;
  signMessage(message: string): Promise<string>;
  disconnect(): Promise<void>;
}

// ------------------------------------------------------------------ EIP-6963

interface Eip6963Detail {
  info: { uuid: string; name: string; icon: string; rdns: string };
  provider: Eip1193;
}

const evmProviders = new Map<string, Eip6963Detail>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

export function onWalletsChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ------------------------------------------------------------------ Wallet Standard (Solana)

interface StdAccount {
  address: string;
  publicKey: Uint8Array;
  chains: readonly string[];
}
interface StdWallet {
  name: string;
  icon: string;
  chains: readonly string[];
  accounts: readonly StdAccount[];
  features: Record<string, unknown>;
}

const solWallets = new Map<string, StdWallet>();

function registerStd(...wallets: StdWallet[]) {
  for (const w of wallets) {
    if (w?.chains?.some((c) => c.startsWith("solana:")) && w.features?.["standard:connect"]) solWallets.set(w.name, w);
  }
  notify();
  return () => {};
}

let started = false;
export function startDiscovery() {
  if (started) return;
  started = true;
  window.addEventListener("eip6963:announceProvider", (e: Event) => {
    const d = (e as CustomEvent<Eip6963Detail>).detail;
    if (d?.info?.uuid) {
      evmProviders.set(d.info.uuid, d);
      notify();
    }
  });
  window.dispatchEvent(new Event("eip6963:requestProvider"));

  const api = Object.freeze({ register: registerStd });
  window.addEventListener("wallet-standard:register-wallet", (e: Event) => {
    const cb = (e as CustomEvent<(api: { register: typeof registerStd }) => void>).detail;
    try {
      cb(api);
    } catch {
      /* ignore misbehaving wallet */
    }
  });
  window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: api }));
}

// ------------------------------------------------------------------ option lists

export function evmOptions(): WalletOption[] {
  const opts: WalletOption[] = [...evmProviders.values()].map((d) => ({
    id: "6963:" + d.info.rdns,
    name: d.info.name,
    icon: d.info.icon,
    connect: () => connectEvm(d.provider, d.info.name, d.info.icon),
  }));
  const legacy = (window as unknown as { ethereum?: Eip1193 & { isMetaMask?: boolean } }).ethereum;
  if (!opts.length && legacy) {
    opts.push({ id: "injected", name: legacy.isMetaMask ? "MetaMask" : "Injected Wallet", connect: () => connectEvm(legacy, "Injected Wallet") });
  }
  if (!opts.length) {
    opts.push({ id: "metamask-install", name: "MetaMask", installUrl: "https://metamask.io/download/", connect: () => Promise.reject(new Error("not installed")) });
    opts.push({ id: "rabby-install", name: "Rabby", installUrl: "https://rabby.io/", connect: () => Promise.reject(new Error("not installed")) });
  }
  return opts;
}

export function solanaOptions(): WalletOption[] {
  const opts: WalletOption[] = [...solWallets.values()].map((w) => ({
    id: "std:" + w.name,
    name: w.name,
    icon: w.icon,
    connect: () => connectStd(w),
  }));
  const g = window as unknown as Record<string, unknown>;
  const names = new Set(opts.map((o) => o.name.toLowerCase()));
  const legacySolflare = g.solflare as LegacySol | undefined;
  if (legacySolflare && !names.has("solflare")) opts.push({ id: "solflare", name: "Solflare", connect: () => connectLegacy(legacySolflare, "Solflare") });
  const legacyBackpack = g.backpack as LegacySol | undefined;
  if (legacyBackpack && !names.has("backpack")) opts.push({ id: "backpack", name: "Backpack", connect: () => connectLegacy(legacyBackpack, "Backpack") });
  if (!names.has("solflare") && !legacySolflare)
    opts.push({ id: "solflare-install", name: "Solflare", installUrl: "https://solflare.com/download", connect: () => Promise.reject(new Error("not installed")) });
  if (!names.has("backpack") && !legacyBackpack)
    opts.push({ id: "backpack-install", name: "Backpack", installUrl: "https://backpack.app/download", connect: () => Promise.reject(new Error("not installed")) });
  return opts;
}

// ------------------------------------------------------------------ connectors

async function connectEvm(provider: Eip1193, name: string, icon?: string): Promise<ConnectedWallet> {
  const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
  const address = accounts[0];
  if (!address) throw new Error("No account returned");
  return {
    kind: "evm",
    name,
    icon,
    address,
    evm: provider,
    signMessage: async (m) => (await provider.request({ method: "personal_sign", params: [toHexUtf8(m), address] })) as string,
    disconnect: async () => {
      await provider.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] }).catch(() => {});
    },
  };
}

async function connectStd(w: StdWallet): Promise<ConnectedWallet> {
  const connect = w.features["standard:connect"] as { connect(): Promise<{ accounts: readonly StdAccount[] }> };
  const res = await connect.connect();
  const account = res.accounts[0] ?? w.accounts[0];
  if (!account) throw new Error("No account returned");
  const sign = w.features["solana:signMessage"] as
    | { signMessage(...i: { account: StdAccount; message: Uint8Array }[]): Promise<{ signature: Uint8Array }[]> }
    | undefined;
  const disc = w.features["standard:disconnect"] as { disconnect(): Promise<void> } | undefined;
  return {
    kind: "solana",
    name: w.name,
    icon: w.icon,
    address: account.address,
    signMessage: async (m) => {
      if (!sign) throw new Error(w.name + " does not support message signing");
      const [out] = await sign.signMessage({ account, message: new TextEncoder().encode(m) });
      return base58Encode(out.signature);
    },
    disconnect: async () => {
      await disc?.disconnect().catch(() => {});
    },
  };
}

interface LegacySol {
  connect(): Promise<unknown>;
  disconnect?(): Promise<void>;
  publicKey?: { toString(): string; toBase58?(): string };
  signMessage?(m: Uint8Array, enc?: string): Promise<{ signature: Uint8Array } | Uint8Array>;
}

async function connectLegacy(p: LegacySol, name: string): Promise<ConnectedWallet> {
  await p.connect();
  const address = p.publicKey?.toBase58?.() ?? p.publicKey?.toString() ?? "";
  if (!address) throw new Error("No public key");
  return {
    kind: "solana",
    name,
    address,
    signMessage: async (m) => {
      if (!p.signMessage) throw new Error(name + " cannot sign messages");
      const out = await p.signMessage(new TextEncoder().encode(m), "utf8");
      return base58Encode(out instanceof Uint8Array ? out : out.signature);
    },
    disconnect: async () => {
      await p.disconnect?.().catch(() => {});
    },
  };
}

export function demoWallet(chain: "evm" | "solana"): ConnectedWallet {
  const address = chain === "evm" ? "0xDe30000000000000000000000000000000000Bf1" : "DemoWa11et1111111111111111111111111111111BIG";
  return {
    kind: "demo",
    name: "Demo Wallet",
    address,
    signMessage: async () => "demo-signature",
    disconnect: async () => {},
  };
}

/** Build signed auth headers for the Worker API (see worker verifyAuth). */
export async function authHeaders(w: ConnectedWallet, action: string, slug: string): Promise<Record<string, string> | null> {
  if (w.kind === "demo") return null;
  const ts = new Date().toISOString();
  const sig = await w.signMessage(authMessage(action, slug, ts));
  return { "X-Wallet-Chain": w.kind, "X-Wallet-Address": w.address, "X-Wallet-Timestamp": ts, "X-Wallet-Signature": sig };
}
