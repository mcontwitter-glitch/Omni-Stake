// Deterministic demo NFTs + an in-browser staking simulator that mirrors the on-chain math
// (per-second accrual × multiplier, lockup, flat fee per NFT capped per tx).
import { PLATFORM, chainType, type Project } from "../../shared/schema.ts";
import { hashStr } from "./util.ts";

export interface DemoNft {
  id: string;
  name: string;
  image: string;
  multiplier: number;
  tier?: string;
}

export interface StakeEntry {
  stakedAt: number; // ms (simulated clock)
  lastClaim: number;
}

export interface DemoState {
  nfts: DemoNft[];
  staked: Map<string, StakeEntry>;
  claimed: number;
  carried: number; // settled-but-unclaimed (from unstakes)
  feesPaid: number;
  timeOffset: number; // ms fast-forwarded (demo time machine)
}

const states = new Map<string, DemoState>();

export function multiplierFor(p: Project, id: string): { m: number; tier?: string } {
  let best = { m: 1, tier: undefined as string | undefined };
  for (const t of p.tiers) if (t.tokenIds.includes(id) && t.multiplier > best.m) best = { m: t.multiplier, tier: t.label };
  return best;
}

function art(p: Project, id: string): string {
  const t = p.theme;
  const seed = hashStr(p.slug + "#" + id);
  const hue = seed % 360;
  const eyes = 30 + (seed % 14);
  const svg =
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 200'>" +
    "<defs><linearGradient id='b' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='" + t.primary + "'/><stop offset='1' stop-color='hsl(" + hue + ",70%,45%)'/></linearGradient></defs>" +
    "<rect width='200' height='200' fill='url(#b)'/>" +
    "<circle cx='" + (40 + (seed % 120)) + "' cy='" + (30 + ((seed >> 3) % 50)) + "' r='" + (18 + (seed % 22)) + "' fill='" + t.secondary + "' opacity='.35'/>" +
    "<ellipse cx='100' cy='128' rx='58' ry='62' fill='hsl(" + ((hue + 180) % 360) + ",45%,30%)'/>" +
    "<ellipse cx='100' cy='112' rx='40' ry='36' fill='hsl(" + ((hue + 160) % 360) + ",55%,70%)'/>" +
    "<circle cx='" + (100 - eyes / 2) + "' cy='104' r='7' fill='#111'/><circle cx='" + (100 + eyes / 2) + "' cy='104' r='7' fill='#111'/>" +
    "<circle cx='" + (102 - eyes / 2) + "' cy='102' r='2.4' fill='#fff'/><circle cx='" + (102 + eyes / 2) + "' cy='102' r='2.4' fill='#fff'/>" +
    "<path d='M86 126 Q100 " + (132 + (seed % 8)) + " 114 126' stroke='#111' stroke-width='4' fill='none' stroke-linecap='round'/>" +
    "</svg>";
  return "data:image/svg+xml," + encodeURIComponent(svg);
}

export function demoState(p: Project): DemoState {
  const key = p.slug;
  let s = states.get(key);
  const ids = Array.from({ length: 12 }, (_, i) => String(i + 1));
  const nfts = ids.map((id) => {
    const { m, tier } = multiplierFor(p, id);
    return { id, name: p.name + " #" + id, image: art(p, id), multiplier: m, tier };
  });
  if (!s) {
    s = { nfts, staked: new Map(), claimed: 0, carried: 0, feesPaid: 0, timeOffset: 0 };
    // pre-stake two so the portal shows live ticking rewards immediately
    const now = Date.now();
    s.staked.set("1", { stakedAt: now - 3 * 3600_000, lastClaim: now - 3 * 3600_000 });
    s.staked.set("2", { stakedAt: now - 3 * 3600_000, lastClaim: now - 3 * 3600_000 });
    states.set(key, s);
  } else {
    s.nfts = nfts; // refresh art / multipliers when the founder edits tiers or colours
  }
  return s;
}

export function demoNow(s: DemoState): number {
  return Date.now() + s.timeOffset;
}

export function pendingFor(p: Project, s: DemoState, id: string, now = demoNow(s)): number {
  const e = s.staked.get(id);
  if (!e) return 0;
  const m = multiplierFor(p, id).m;
  return (((now - e.lastClaim) / 86_400_000) * p.dailyEmission * m);
}

export function totalPending(p: Project, s: DemoState): number {
  const now = demoNow(s);
  let t = s.carried;
  for (const id of s.staked.keys()) t += pendingFor(p, s, id, now);
  return t;
}

export function dailyYield(p: Project, s: DemoState): number {
  let t = 0;
  for (const id of s.staked.keys()) t += p.dailyEmission * multiplierFor(p, id).m;
  return t;
}

export function feeFor(p: Project, n: number): { fee: number; capped: boolean; per: number; cap: number; symbol: string } {
  const ct = chainType(p.chain);
  const per = PLATFORM.feePerNft[ct];
  const cap = PLATFORM.maxFeePerTx[ct];
  const raw = n * per;
  return { fee: Math.min(raw, cap), capped: raw >= cap - 1e-12 && n > 1, per, cap, symbol: ct === "solana" ? "SOL" : nativeOf(p) };
}

function nativeOf(p: Project): string {
  return ({ apechain: "APE", bnb: "BNB" } as Record<string, string>)[p.chain] ?? "ETH";
}

export function unlockAt(p: Project, e: StakeEntry): number {
  return e.stakedAt + p.lockupDays * 86_400_000;
}

export function stake(p: Project, s: DemoState, ids: string[]) {
  const now = demoNow(s);
  for (const id of ids) if (!s.staked.has(id)) s.staked.set(id, { stakedAt: now, lastClaim: now });
  s.feesPaid += feeFor(p, ids.length).fee;
}

export function unstake(p: Project, s: DemoState, ids: string[]): { ok: string[]; locked: string[] } {
  const now = demoNow(s);
  const ok: string[] = [];
  const locked: string[] = [];
  for (const id of ids) {
    const e = s.staked.get(id);
    if (!e) continue;
    if (now < unlockAt(p, e)) {
      locked.push(id);
      continue;
    }
    s.carried += pendingFor(p, s, id, now);
    s.staked.delete(id);
    ok.push(id);
  }
  if (ok.length) {
    s.feesPaid += feeFor(p, ok.length).fee;
    s.claimed += s.carried; // unstake pays out like the contract
    s.carried = 0;
  }
  return { ok, locked };
}

export function claim(p: Project, s: DemoState): number {
  const now = demoNow(s);
  let amt = s.carried;
  for (const [id, e] of s.staked) {
    amt += pendingFor(p, s, id, now);
    e.lastClaim = now;
  }
  s.carried = 0;
  s.claimed += amt;
  s.feesPaid += feeFor(p, Math.max(1, s.staked.size)).fee;
  return amt;
}
