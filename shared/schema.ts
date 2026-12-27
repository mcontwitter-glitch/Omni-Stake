// Shared project / theme schema for the OmniStake worker API and web app.

export type ChainId = "solana" | "apechain" | "bnb" | "ethereum" | "base" | "arbitrum";
export type ChainType = "solana" | "evm";
export type StakingMode = "freeze" | "vault";
export type CardStyle = "glass" | "solid" | "outlined";
export type BgStyle = "solid" | "gradient" | "mesh" | "grid" | "dots" | "image";
export type BgImageFit = "cover" | "contain" | "repeat";
export type ButtonStyle = "solid" | "gradient" | "outline";
export type LogoShape = "rounded" | "circle" | "square";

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

/**
 * Founder theme. The first block is the original (v1) schema and stays required; everything in
 * ThemeExtras is optional and resolved from the base colours by resolveTheme(), so older theme
 * JSONs keep working unchanged. Aliases: bgColor = bg, surfaceColor = surface, textColor = text,
 * mutedColor = muted (accepted on import / API via normalizeThemeInput).
 */
export interface Theme extends Partial<ThemeExtras> {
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

export interface ThemeExtras {
  // page background
  bgGradientAngle: number; // 0-360 deg
  bgGradientMid: string;
  bgGradientMidEnabled: boolean;
  bgGradientEnd: string;
  meshColor1: string;
  meshColor2: string;
  meshColor3: string;
  meshIntensity: number; // 0-100 %
  gridColor: string;
  gridOpacity: number; // 0-100 %
  gridSize: number; // 24-96 px
  dotColor: string;
  dotSpacing: number; // 8-64 px
  dotOpacity: number; // 0-100 %
  bgImageFit: BgImageFit;
  bgImageBlur: number; // 0-24 px
  bgOverlayColor: string;
  bgOverlayOpacity: number; // 0-90 %
  noiseEnabled: boolean;
  noiseOpacity: number; // 0-100 %
  // hero
  heroOverlayColor: string;
  // surfaces & borders
  surfaceElevated: string;
  borderColor: string;
  surfaceOpacity: number; // 40-100 %
  glassBlur: number; // 0-24 px
  // buttons & actions
  buttonPrimaryBg: string;
  buttonPrimaryText: string;
  buttonSecondaryBg: string;
  buttonSecondaryText: string;
  dangerColor: string;
  buttonStyle: ButtonStyle;
  // typography, rewards & badges
  headingColor: string;
  rewardColor: string;
  badgeBg: string;
  badgeText: string;
  pillBg: string;
  pillText: string;
  // logo fallback (monogram) + visibility
  logoText: string; // 0-3 chars, blank = first letter of the project name
  logoShape: LogoShape;
  logoHidden: boolean;
}

export type ResolvedTheme = Theme & ThemeExtras;

export const EXTRA_COLOR_KEYS = [
  "bgGradientMid", "bgGradientEnd", "meshColor1", "meshColor2", "meshColor3", "gridColor", "dotColor",
  "bgOverlayColor", "heroOverlayColor", "surfaceElevated", "borderColor", "buttonPrimaryBg", "buttonPrimaryText",
  "buttonSecondaryBg", "buttonSecondaryText", "dangerColor", "headingColor", "rewardColor", "badgeBg", "badgeText",
  "pillBg", "pillText",
] as const;

/** Numeric extras with their allowed [min, max]. */
export const EXTRA_RANGES: Record<string, [number, number]> = {
  bgGradientAngle: [0, 360],
  meshIntensity: [0, 100],
  gridOpacity: [0, 100],
  gridSize: [24, 96],
  dotSpacing: [8, 64],
  dotOpacity: [0, 100],
  bgImageBlur: [0, 24],
  bgOverlayOpacity: [0, 90],
  noiseOpacity: [0, 100],
  surfaceOpacity: [40, 100],
  glassBlur: [0, 24],
};

// ---------------------------------------------------------------- colour helpers

export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  const n = m ? parseInt(m[1], 16) : 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  return "#" + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
}

export function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return "rgba(" + r + ", " + g + ", " + b + ", " + Math.max(0, Math.min(1, alpha)).toFixed(3) + ")";
}

/** Mix hex a toward hex b by t (0-1). */
export function mixHex(a: string, b: string, t: number): string {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return rgbToHex(x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t);
}

export function hslToHex(h: number, s: number, l: number): string {
  h = ((h % 360) + 360) % 360;
  s /= 100;
  l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return rgbToHex(f(0) * 255, f(8) * 255, f(4) * 255);
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.x contrast ratio (1-21). */
export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

export function contrastGrade(ratio: number): "AAA" | "AA" | "AA Large" | "Low" {
  return ratio >= 7 ? "AAA" : ratio >= 4.5 ? "AA" : ratio >= 3 ? "AA Large" : "Low";
}

export function isLight(hex: string): boolean {
  return luminance(hex) > 0.4;
}

/** Fill every optional field from the base palette (explicit founder values always win). */
export function resolveTheme(t: Theme): ResolvedTheme {
  const light = isLight(t.bg);
  const d: ThemeExtras = {
    bgGradientAngle: 135,
    bgGradientMid: t.secondary,
    bgGradientMidEnabled: false,
    bgGradientEnd: mixHex(t.bg, t.primary, 0.35),
    meshColor1: t.primary,
    meshColor2: t.secondary,
    meshColor3: mixHex(t.primary, t.secondary, 0.5),
    meshIntensity: 45,
    gridColor: t.primary,
    gridOpacity: 14,
    gridSize: 32,
    dotColor: t.muted,
    dotSpacing: 22,
    dotOpacity: 35,
    bgImageFit: "cover",
    bgImageBlur: 0,
    bgOverlayColor: t.bg,
    bgOverlayOpacity: 55,
    noiseEnabled: false,
    noiseOpacity: 18,
    heroOverlayColor: "#000000",
    surfaceElevated: mixHex(t.surface, t.text, 0.07),
    borderColor: mixHex(t.surface, t.text, light ? 0.14 : 0.16),
    surfaceOpacity: t.cardStyle === "glass" ? 62 : 100,
    glassBlur: 16,
    buttonPrimaryBg: t.primary,
    buttonPrimaryText: isLight(t.primary) ? mixHex(t.bg, "#000000", light ? 0.9 : 0) : "#ffffff",
    buttonSecondaryBg: mixHex(t.surface, t.text, 0.06),
    buttonSecondaryText: t.text,
    dangerColor: "#ff4d5e",
    buttonStyle: "gradient",
    headingColor: t.text,
    rewardColor: t.primary,
    badgeBg: t.secondary,
    badgeText: isLight(t.secondary) ? "#0b0b12" : "#ffffff",
    pillBg: mixHex(t.surface, t.text, 0.04),
    pillText: t.text,
    logoText: "",
    logoShape: "rounded",
    logoHidden: false,
  };
  const out = { ...d } as ResolvedTheme;
  for (const [k, v] of Object.entries(t)) if (v !== undefined && v !== null) (out as unknown as Record<string, unknown>)[k] = v;
  return out;
}

const THEME_KEYS = new Set<string>([
  "preset", "bg", "surface", "primary", "secondary", "text", "muted", "font", "radius", "cardStyle", "bgStyle", "bgImage",
  "heroHeight", "heroOverlay", "logoUrl", "bannerUrl", "customCss", ...EXTRA_COLOR_KEYS, ...Object.keys(EXTRA_RANGES),
  "bgGradientMidEnabled", "bgImageFit", "noiseEnabled", "buttonStyle", "logoText", "logoShape", "logoHidden",
]);
const THEME_ALIASES: Record<string, string> = { bgColor: "bg", surfaceColor: "surface", textColor: "text", mutedColor: "muted" };

/** Accept untrusted theme JSON (incl. alias keys), keep only known keys, lowercase hex colours. */
export function normalizeThemeInput(input: unknown): Partial<Theme> {
  const out: Record<string, unknown> = {};
  if (!input || typeof input !== "object") return out;
  for (const [rawKey, v] of Object.entries(input as Record<string, unknown>)) {
    const k = THEME_ALIASES[rawKey] ?? rawKey;
    if (!THEME_KEYS.has(k) || v === undefined) continue;
    out[k] = typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : v;
  }
  return out as Partial<Theme>;
}

/** Cohesive random palette (dark or light) + a random rich background mode. */
export function randomPalette(seed = Math.random()): Partial<Theme> {
  const rnd = (() => {
    let x = Math.floor(seed * 2 ** 31) || 1;
    return () => ((x = (x * 48271) % 2147483647) / 2147483647);
  })();
  const hue = Math.floor(rnd() * 360);
  const light = rnd() < 0.3;
  const harmony = [150, 180, 210, 40, -40][Math.floor(rnd() * 5)];
  const primary = hslToHex(hue, 80 + rnd() * 15, light ? 48 : 60);
  const secondary = hslToHex(hue + harmony, 75 + rnd() * 20, light ? 45 : 62);
  const bg = light ? hslToHex(hue, 30, 96) : hslToHex(hue, 35, 5 + rnd() * 3);
  const surface = light ? "#ffffff" : hslToHex(hue, 30, 11 + rnd() * 3);
  const modes: BgStyle[] = ["mesh", "gradient", "grid", "dots", "mesh"];
  return {
    preset: "custom",
    bg,
    surface,
    primary,
    secondary,
    text: light ? hslToHex(hue, 40, 10) : hslToHex(hue, 30, 94),
    muted: light ? hslToHex(hue, 15, 42) : hslToHex(hue, 18, 64),
    bgStyle: modes[Math.floor(rnd() * modes.length)],
    cardStyle: light ? "solid" : rnd() < 0.6 ? "glass" : "outlined",
    bgGradientAngle: Math.floor(rnd() * 360),
    bgGradientMidEnabled: rnd() < 0.5,
    meshIntensity: 35 + Math.floor(rnd() * 40),
  };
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

/** Editable visible labels (all optional; blank/missing = default). */
export interface Labels {
  statRate: string;
  statLockup: string;
  statStaked: string;
  statPool: string;
  rewardsTitle: string;
  claimButton: string;
  stakeButton: string;
  unstakeButton: string;
  connectTitle: string;
  footerNote: string;
}

export const LABEL_DEFAULTS: Labels = {
  statRate: "Daily Rate",
  statLockup: "Lockup",
  statStaked: "Staked",
  statPool: "Reward Pool",
  rewardsTitle: "Pending rewards",
  claimButton: "Claim Rewards",
  stakeButton: "Stake",
  unstakeButton: "Unstake",
  connectTitle: "Connect your wallet",
  footerNote: "",
};

export const LABEL_MAX = 40;
export type LabelKey = keyof Labels;
export const LABEL_KEYS = Object.keys(LABEL_DEFAULTS) as LabelKey[];

/** Resolve a visible label: founder override, else default. footerNote defaults by staking mode. */
export function labelFor(p: Pick<Project, "labels" | "stakingMode">, k: LabelKey): string {
  const v = p.labels?.[k];
  if (typeof v === "string" && v.trim()) return v.trim();
  if (k === "footerNote") return p.stakingMode === "freeze" ? "NFTs never leave your wallet" : "Emergency unstake always available";
  return LABEL_DEFAULTS[k];
}

/** Keep only known label keys with trimmed string values; blank values are dropped (= default). */
export function normalizeLabels(input: unknown): Partial<Labels> {
  const out: Partial<Labels> = {};
  if (!input || typeof input !== "object") return out;
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (!(LABEL_KEYS as string[]).includes(k)) continue;
    if (typeof v === "string") {
      const t = v.replace(/\s+/g, " ").trim();
      if (t) out[k as LabelKey] = t;
    } else out[k as LabelKey] = v as string; // left for validateLabels to reject
  }
  return out;
}

export function validateLabels(l: unknown): string[] {
  const e: string[] = [];
  if (l === undefined) return e;
  if (!l || typeof l !== "object" || Array.isArray(l)) return ["labels must be an object"];
  for (const [k, v] of Object.entries(l as Record<string, unknown>)) {
    if (!(LABEL_KEYS as string[]).includes(k)) e.push("labels." + k + " is not a known label");
    else if (typeof v !== "string") e.push("labels." + k + " must be a string");
    else if (v.length > LABEL_MAX) e.push("labels." + k + " too long (" + LABEL_MAX + " max)");
    else if (/[<>\u0000-\u001f]/.test(v)) e.push("labels." + k + " has invalid characters");
  }
  return e;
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
  labels?: Partial<Labels>; // optional visible-label overrides (old projects: defaults)
  stats: { staked: number; supply: number; rewardPool: number };
  stakingContract?: string; // EVM MultiCollectionStaking address / Solana program id
  poolId?: string;
  owner?: string; // founder wallet allowed to edit
  demo?: boolean;
  createdAt: string;
  updatedAt: string;
}

export const PLATFORM = {
  name: "OmniStake",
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

export type PresetTheme = Omit<Theme, "logoUrl" | "bannerUrl" | "customCss" | "bgImage">;

export const PRESETS: Record<string, PresetTheme> = {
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
    bgStyle: "mesh",
    heroHeight: 260,
    heroOverlay: 0.45,
    meshIntensity: 40,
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
    bgGradientAngle: 160,
    bgGradientEnd: "#2a1f0c",
    buttonStyle: "solid",
    buttonPrimaryText: "#0b0906",
    badgeText: "#0b0906",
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
    buttonStyle: "outline",
    noiseEnabled: true,
    noiseOpacity: 22,
    buttonPrimaryText: "#020a02",
    badgeText: "#020a02",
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
    bgStyle: "mesh",
    heroHeight: 300,
    heroOverlay: 0.35,
    meshColor3: "#7b2ff7",
    meshIntensity: 55,
  },
  "emerald-cyber": {
    preset: "emerald-cyber",
    bg: "#03110c",
    surface: "#082019",
    primary: "#10f5a0",
    secondary: "#00c2ff",
    text: "#e6fff5",
    muted: "#6fa894",
    font: "Sora",
    radius: 10,
    cardStyle: "glass",
    bgStyle: "dots",
    heroHeight: 240,
    heroOverlay: 0.5,
    dotColor: "#10f5a0",
    dotSpacing: 20,
    dotOpacity: 22,
    buttonPrimaryText: "#03110c",
    rewardColor: "#10f5a0",
    badgeText: "#03110c",
  },
  "crimson-forge": {
    preset: "crimson-forge",
    bg: "#120405",
    surface: "#1f0a0c",
    primary: "#ff3b3b",
    secondary: "#ff9f1c",
    text: "#fff1ec",
    muted: "#b07c76",
    font: "Bebas Neue",
    radius: 4,
    cardStyle: "solid",
    bgStyle: "gradient",
    heroHeight: 260,
    heroOverlay: 0.5,
    bgGradientAngle: 200,
    bgGradientMidEnabled: true,
    bgGradientMid: "#3a0a0e",
    bgGradientEnd: "#120405",
    noiseEnabled: true,
    noiseOpacity: 16,
    buttonStyle: "solid",
    rewardColor: "#ff9f1c",
    dangerColor: "#ff9f1c",
  },
  "arctic-glass": {
    preset: "arctic-glass",
    bg: "#eaf4fb",
    surface: "#ffffff",
    primary: "#2b7cff",
    secondary: "#7fd8ff",
    text: "#0c1d33",
    muted: "#5b7290",
    font: "Outfit",
    radius: 20,
    cardStyle: "glass",
    bgStyle: "mesh",
    heroHeight: 240,
    heroOverlay: 0.1,
    meshColor1: "#9ccfff",
    meshColor2: "#c9f1ff",
    meshColor3: "#d9d2ff",
    meshIntensity: 75,
    surfaceOpacity: 70,
    glassBlur: 20,
    heroOverlayColor: "#ffffff",
    buttonPrimaryText: "#ffffff",
    badgeText: "#0c1d33",
  },
  "solar-flare": {
    preset: "solar-flare",
    bg: "#140a00",
    surface: "#22140a",
    primary: "#ffb000",
    secondary: "#ff5e00",
    text: "#fff6e5",
    muted: "#bf9c73",
    font: "Syne",
    radius: 18,
    cardStyle: "glass",
    bgStyle: "mesh",
    heroHeight: 280,
    heroOverlay: 0.4,
    meshColor1: "#ff5e00",
    meshColor2: "#ffb000",
    meshColor3: "#ff2d55",
    meshIntensity: 50,
    buttonPrimaryText: "#140a00",
    badgeText: "#140a00",
  },
};

export const PRESET_LABELS: Record<string, string> = {
  "midnight-neon": "Midnight Neon",
  "clean-studio": "Clean Studio",
  "obsidian-gold": "Obsidian Gold",
  "retro-terminal": "Retro Terminal",
  "vapor-sunset": "Vapor Sunset",
  "emerald-cyber": "Emerald Cyber",
  "crimson-forge": "Crimson Forge",
  "arctic-glass": "Arctic Glass",
  "solar-flare": "Solar Flare",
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

/** Validate an untrusted (normalised) theme. Returns errors (empty = ok). */
/** Uploaded images are stored inline as data URLs; the client resizes/compresses them below this. */
export const MAX_DATA_URL = 150_000;
const LOGO_DATA_URL = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

export function validateTheme(t: Partial<Theme>): string[] {
  const e: string[] = [];
  for (const k of ["bg", "surface", "primary", "secondary", "text", "muted", ...EXTRA_COLOR_KEYS] as const) {
    const v = (t as Record<string, unknown>)[k];
    if (v !== undefined && !HEX.test(String(v))) e.push("theme." + k + " must be #rrggbb");
  }
  for (const [k, [lo, hi]] of Object.entries(EXTRA_RANGES)) {
    const v = (t as Record<string, unknown>)[k];
    if (v !== undefined && !(typeof v === "number" && v >= lo && v <= hi)) e.push("theme." + k + " must be " + lo + "-" + hi);
  }
  for (const k of ["bgGradientMidEnabled", "noiseEnabled", "logoHidden"] as const) {
    if (t[k] !== undefined && typeof t[k] !== "boolean") e.push("theme." + k + " must be boolean");
  }
  if (t.radius !== undefined && !(t.radius >= 0 && t.radius <= 28)) e.push("theme.radius must be 0-28");
  if (t.heroOverlay !== undefined && !(t.heroOverlay >= 0 && t.heroOverlay <= 1)) e.push("theme.heroOverlay must be 0-1");
  if (t.heroHeight !== undefined && !(t.heroHeight >= 120 && t.heroHeight <= 520)) e.push("theme.heroHeight must be 120-520");
  if (t.cardStyle !== undefined && !["glass", "solid", "outlined"].includes(t.cardStyle)) e.push("theme.cardStyle invalid");
  if (t.bgStyle !== undefined && !["solid", "gradient", "mesh", "grid", "dots", "image"].includes(t.bgStyle)) e.push("theme.bgStyle invalid");
  if (t.bgImageFit !== undefined && !["cover", "contain", "repeat"].includes(t.bgImageFit)) e.push("theme.bgImageFit invalid");
  if (t.buttonStyle !== undefined && !["solid", "gradient", "outline"].includes(t.buttonStyle)) e.push("theme.buttonStyle invalid");
  if (t.customCss !== undefined && String(t.customCss).length > 20_000) e.push("theme.customCss too long (20k max)");
  if (t.logoShape !== undefined && !["rounded", "circle", "square"].includes(t.logoShape)) e.push("theme.logoShape invalid");
  if (t.logoText !== undefined && (typeof t.logoText !== "string" || [...t.logoText].length > 3 || /[<>&"'\u0000-\u001f]/.test(t.logoText))) e.push("theme.logoText must be 0-3 plain characters");
  for (const k of ["logoUrl", "bannerUrl", "bgImage"] as const) {
    const v = t[k];
    if (v === undefined || v === "") continue;
    if (typeof v !== "string") e.push("theme." + k + " must be a string");
    else if (v.startsWith("data:")) {
      const ok = k === "logoUrl" ? LOGO_DATA_URL.test(v) : /^data:image\/(png|jpeg|webp|gif|svg\+xml)[;,]/.test(v);
      if (!ok) e.push("theme." + k + (k === "logoUrl" ? " upload must be a base64 PNG, JPEG, WebP or GIF" : " must be https:// or data:image/"));
      else if (v.length > MAX_DATA_URL) e.push("theme." + k + " image too large (max " + Math.round(MAX_DATA_URL / 1000) + "k chars, ~" + Math.round((MAX_DATA_URL * 3) / 4 / 1024) + " KB)");
    } else if (!/^https:\/\/[^\s"'<>]+$/.test(v)) e.push("theme." + k + " must be https:// or data:image/");
    else if (v.length > 2048) e.push("theme." + k + " URL too long (2048 max)");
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
  if (p.tagline !== undefined && String(p.tagline).length > 160) e.push("tagline too long (160 max)");
  if (p.theme) e.push(...validateTheme(p.theme));
  e.push(...validateLabels(p.labels));
  return e;
}

const now = "2026-12-26T00:00:00.000Z";

export const SEED_PROJECTS: Project[] = [
  {
    slug: "cyber-ronin",
    name: "Cyber Ronin",
    tagline: "Freeze-stake your Ronin. It never leaves your wallet.",
    chain: "solana",
    collectionAddress: "RoNiN1111111111111111111111111111111111111",
    rewardToken: { symbol: "SHARD", address: "SHaRD11111111111111111111111111111111111111", decimals: 9 },
    dailyEmission: 12,
    lockupDays: 0,
    stakingMode: "freeze",
    tiers: [
      { label: "1:1", multiplier: 3, tokenIds: ["1", "7"] },
      { label: "Rare", multiplier: 1.5, tokenIds: ["3", "5", "9"] },
    ],
    socials: { x: "https://x.com/cyberronin", website: "https://example.com/cyber-ronin" },
    theme: themeFromPreset("midnight-neon"),
    stats: { staked: 1873, supply: 3333, rewardPool: 2_450_000 },
    stakingContract: PLATFORM.solanaProgramId,
    poolId: "0",
    demo: true,
    createdAt: now,
    updatedAt: now,
  },
  {
    slug: "apex-mechs",
    name: "Apex Mechs",
    tagline: "Deploy your Mech on ApeChain and earn $CORE every second.",
    chain: "apechain",
    collectionAddress: "0x000000000000000000000000000000000000ae0c",
    rewardToken: { symbol: "CORE", address: "0x000000000000000000000000000000000000c03e", decimals: 18 },
    dailyEmission: 25,
    lockupDays: 7,
    stakingMode: "vault",
    tiers: [
      { label: "1:1", multiplier: 3, tokenIds: ["2", "8"] },
      { label: "Rare", multiplier: 1.5, tokenIds: ["4", "6"] },
    ],
    socials: { x: "https://x.com/apexmechs", website: "https://example.com/apex-mechs" },
    theme: themeFromPreset("vapor-sunset"),
    stats: { staked: 2210, supply: 4444, rewardPool: 8_000_000 },
    poolId: "1",
    demo: true,
    createdAt: now,
    updatedAt: now,
  },
];

/** Exact message a founder wallet signs for API writes (verified by the worker). */
export function authMessage(action: string, slug: string, timestamp: string): string {
  return "OmniStake\nAction: " + action + "\nSlug: " + slug + "\nTimestamp: " + timestamp;
}
