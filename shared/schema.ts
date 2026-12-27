// Shared project / theme schema for the BIG Staking worker API and web app.

export type ChainId = "solana" | "apechain" | "bnb" | "ethereum" | "base" | "arbitrum";
export type ChainType = "solana" | "evm";
export type StakingMode = "freeze" | "vault";
export type CardStyle = "glass" | "solid" | "outlined";
export type BgStyle = "solid" | "gradient" | "grid" | "image";

export interface ChainInfo {
  id: ChainId;
  name: string;
  type: ChainType;
  evmChainId?: number;
  native: string;
  explorer: string;
  color: string;
}

export const CHAINS: Record<ChainId, ChainInfo> = {
  solana: { id: "solana", name: "Solana", type: "solana", native: "SOL", explorer: "https://solscan.io", color: "#14f195" },
  apechain: { id: "apechain", name: "ApeChain", type: "evm", evmChainId: 33139, native: "APE", explorer: "https://apescan.io", color: "#0054fa" },
  bnb: { id: "bnb", name: "BNB Chain", type: "evm", evmChainId: 56, native: "BNB", explorer: "https://bscscan.com", color: "#f0b90b" },
  ethereum: { id: "ethereum", name: "Ethereum", type: "evm", evmChainId: 1, native: "ETH", explorer: "https://etherscan.io", color: "#8a92b2" },
  base: { id: "base", name: "Base", type: "evm", evmChainId: 8453, native: "ETH", explorer: "https://basescan.org", color: "#0052ff" },
  arbitrum: { id: "arbitrum", name: "Arbitrum", type: "evm", evmChainId: 42161, native: "ETH", explorer: "https://arbiscan.io", color: "#28a0f0" },
};

export interface Theme {
  preset: string;
  bg: string;
  surface: string;
  primary: string;
  secondary: string;
  text: string;
  muted: string;
  font: string;
  radius: number; // px, 0-28
  cardStyle: CardStyle;
  bgStyle: BgStyle;
  bgImage: string;
  heroHeight: number; // px
  heroOverlay: number; // 0-1
  logoUrl: string;
  bannerUrl: string;
  customCss: string;
}

export interface MultiplierTier {
  label: string;
  multiplier: number; // 1.0 - 10.0
  tokenIds: string[];
}

export interface Socials {
  x?: string;
  discord?: string;
  website?: string;
  telegram?: string;
}

export interface Project {
  slug: string;
  name: string;
  tagline: string;
  chain: ChainId;
  collectionAddress: string;
  rewardToken: { symbol: string; address: string; decimals: number };
  dailyEmission: number; // tokens per 1.0x NFT per day
  lockupDays: number;
  stakingMode: StakingMode;
  tiers: MultiplierTier[];
  socials: Socials;
  theme: Theme;
  stats: { staked: number; supply: number; rewardPool: number };
  stakingContract?: string; // EVM MultiCollectionStaking address / Solana program id
  poolId?: string;
  owner?: string; // founder wallet allowed to edit
  demo?: boolean;
  createdAt: string;
  updatedAt: string;
}

export const PLATFORM = {
  name: "BIG Staking",
  treasuryEvm: "0xca89ae48a5c61d13e78236daa4ac29ee588ea475",
  solanaProgramId: "3jaWvkLtXrtUwXaAHUafKbJ4iBrjDKEFPAqHgu8vuagH",
  feePerNft: { evm: 0.0002, solana: 0.0002 }, // native units
  maxFeePerTx: { evm: 0.002, solana: 0.002 },
};

export const FONTS = [
  "Space Grotesk",
  "Inter",
  "Sora",
  "Outfit",
  "Orbitron",
  "Press Start 2P",
  "VT323",
  "Playfair Display",
  "Syne",
  "JetBrains Mono",
  "Bebas Neue",
  "Poppins",
];

export const PRESETS: Record<string, Omit<Theme, "logoUrl" | "bannerUrl" | "customCss" | "bgImage">> = {
  "midnight-neon": {
    preset: "midnight-neon",
    bg: "#07070f",
    surface: "#12122a",
    primary: "#7c5cff",
    secondary: "#00e5ff",
    text: "#eef0ff",
    muted: "#8b8fb5",
    font: "Space Grotesk",
    radius: 16,
    cardStyle: "glass",
    bgStyle: "gradient",
    heroHeight: 260,
    heroOverlay: 0.45,
  },
  "clean-studio": {
    preset: "clean-studio",
    bg: "#f6f7fb",
    surface: "#ffffff",
    primary: "#1f6feb",
    secondary: "#10b981",
    text: "#0f172a",
    muted: "#64748b",
    font: "Inter",
    radius: 12,
    cardStyle: "solid",
    bgStyle: "solid",
    heroHeight: 220,
    heroOverlay: 0.2,
  },
  "obsidian-gold": {
    preset: "obsidian-gold",
    bg: "#0b0906",
    surface: "#17130c",
    primary: "#d4a64a",
    secondary: "#f3e3b5",
    text: "#f6efe0",
    muted: "#a39373",
    font: "Playfair Display",
    radius: 6,
    cardStyle: "outlined",
    bgStyle: "gradient",
    heroHeight: 280,
    heroOverlay: 0.55,
  },
  "retro-terminal": {
    preset: "retro-terminal",
    bg: "#020a02",
    surface: "#061406",
    primary: "#33ff66",
    secondary: "#ffcc00",
    text: "#b6ffc4",
    muted: "#4f9a5e",
    font: "VT323",
    radius: 0,
    cardStyle: "outlined",
    bgStyle: "grid",
    heroHeight: 200,
    heroOverlay: 0.6,
  },
  "vapor-sunset": {
    preset: "vapor-sunset",
    bg: "#1a0b2e",
    surface: "#2b1450",
    primary: "#ff4fa3",
    secondary: "#ffb347",
    text: "#fff0fb",
    muted: "#c79ad8",
    font: "Outfit",
    radius: 24,
    cardStyle: "glass",
    bgStyle: "gradient",
    heroHeight: 300,
    heroOverlay: 0.35,
  },
};

export const PRESET_LABELS: Record<string, string> = {
  "midnight-neon": "Midnight Neon",
  "clean-studio": "Clean Studio",
  "obsidian-gold": "Obsidian Gold",
  "retro-terminal": "Retro Terminal",
  "vapor-sunset": "Vapor Sunset",
};

export function themeFromPreset(id: string, base?: Partial<Theme>): Theme {
  const p = PRESETS[id] ?? PRESETS["midnight-neon"];
  return {
    logoUrl: "",
    bannerUrl: "",
    customCss: "",
    bgImage: "",
    ...base,
    ...p,
  };
}

export function chainType(c: ChainId): ChainType {
  return CHAINS[c]?.type ?? "evm";
}

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

const HEX = /^#[0-9a-fA-F]{6}$/;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;

/** Validate & normalise an untrusted theme. Returns errors (empty = ok). */
export function validateTheme(t: Partial<Theme>): string[] {
  const e: string[] = [];
  for (const k of ["bg", "surface", "primary", "secondary", "text", "muted"] as const) {
    if (t[k] !== undefined && !HEX.test(String(t[k]))) e.push("theme." + k + " must be #rrggbb");
  }
  if (t.radius !== undefined && !(t.radius >= 0 && t.radius <= 28)) e.push("theme.radius must be 0-28");
  if (t.heroOverlay !== undefined && !(t.heroOverlay >= 0 && t.heroOverlay <= 1)) e.push("theme.heroOverlay must be 0-1");
  if (t.heroHeight !== undefined && !(t.heroHeight >= 120 && t.heroHeight <= 520)) e.push("theme.heroHeight must be 120-520");
  if (t.cardStyle !== undefined && !["glass", "solid", "outlined"].includes(t.cardStyle)) e.push("theme.cardStyle invalid");
  if (t.bgStyle !== undefined && !["solid", "gradient", "grid", "image"].includes(t.bgStyle)) e.push("theme.bgStyle invalid");
  if (t.customCss !== undefined && String(t.customCss).length > 20_000) e.push("theme.customCss too long (20k max)");
  for (const k of ["logoUrl", "bannerUrl", "bgImage"] as const) {
    const v = t[k];
    if (v && !/^(https:\/\/|data:image\/)/.test(v)) e.push("theme." + k + " must be https:// or data:image/");
  }
  return e;
}

export function validateProject(p: Partial<Project>): string[] {
  const e: string[] = [];
  if (!p.slug || !SLUG.test(p.slug)) e.push("slug must be lowercase a-z, 0-9, - (1-48 chars)");
  if (!p.name || p.name.length > 64) e.push("name required (max 64)");
  if (!p.chain || !(p.chain in CHAINS)) e.push("chain invalid");
  if (p.chain && p.collectionAddress) {
    const ok = chainType(p.chain) === "evm"
      ? /^0x[0-9a-fA-F]{40}$/.test(p.collectionAddress)
      : /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(p.collectionAddress);
    if (!ok) e.push("collectionAddress does not match chain format");
  }
  if (p.dailyEmission !== undefined && !(p.dailyEmission >= 0)) e.push("dailyEmission must be >= 0");
  if (p.lockupDays !== undefined && !(p.lockupDays >= 0 && p.lockupDays <= 365)) e.push("lockupDays must be 0-365");
  if (p.stakingMode && !["freeze", "vault"].includes(p.stakingMode)) e.push("stakingMode invalid");
  if (p.stakingMode === "freeze" && p.chain && chainType(p.chain) === "evm") e.push("freeze (non-custodial) mode is Solana-only; EVM pools use vault");
  for (const t of p.tiers ?? []) {
    if (!(t.multiplier >= 1 && t.multiplier <= 10)) e.push("tier '" + t.label + "' multiplier must be 1-10x");
  }
  if (p.theme) e.push(...validateTheme(p.theme));
  return e;
}

const now = "2026-12-26T00:00:00.000Z";

export const SEED_PROJECTS: Project[] = [
  {
    slug: "neon-yetis",
    name: "Neon Yetis",
    tagline: "Freeze-stake your Yeti. It never leaves your wallet.",
    chain: "solana",
    collectionAddress: "YETiS1111111111111111111111111111111111111",
    rewardToken: { symbol: "FROST", address: "FRoST11111111111111111111111111111111111111", decimals: 9 },
    dailyEmission: 12,
    lockupDays: 0,
    stakingMode: "freeze",
    tiers: [
      { label: "1:1", multiplier: 3, tokenIds: ["1", "7"] },
      { label: "Rare", multiplier: 1.5, tokenIds: ["3", "5", "9"] },
    ],
    socials: { x: "https://x.com/bigfoot404_", website: "https://bigfoot404.biz" },
    theme: themeFromPreset("midnight-neon"),
    stats: { staked: 1873, supply: 3333, rewardPool: 2_450_000 },
    stakingContract: PLATFORM.solanaProgramId,
    poolId: "0",
    demo: true,
    createdAt: now,
    updatedAt: now,
  },
  {
    slug: "lil-foots",
    name: "Lil Foots",
    tagline: "Stake your Foot on ApeChain and earn $STEPS every second.",
    chain: "apechain",
    collectionAddress: "0x0000000000000000000000000000000000004404",
    rewardToken: { symbol: "STEPS", address: "0x0000000000000000000000000000000000005735", decimals: 18 },
    dailyEmission: 25,
    lockupDays: 7,
    stakingMode: "vault",
    tiers: [
      { label: "1:1", multiplier: 3, tokenIds: ["2", "8"] },
      { label: "Rare", multiplier: 1.5, tokenIds: ["4", "6"] },
    ],
    socials: { x: "https://x.com/bigfoot0077_", website: "https://bigfoot404.biz" },
    theme: themeFromPreset("vapor-sunset"),
    stats: { staked: 2210, supply: 4404, rewardPool: 8_000_000 },
    poolId: "1",
    demo: true,
    createdAt: now,
    updatedAt: now,
  },
];

/** Exact message a founder wallet signs for API writes (verified by the worker). */
export function authMessage(action: string, slug: string, timestamp: string): string {
  return "BIG Staking\nAction: " + action + "\nSlug: " + slug + "\nTimestamp: " + timestamp;
}
