import { resolveTheme, rgba, type ResolvedTheme, type Theme } from "../../shared/schema.ts";

const SINGLE_WEIGHT = new Set(["Press Start 2P", "VT323", "Bebas Neue"]);

export function fontHref(font: string): string {
  const fam = encodeURIComponent(font).replace(/%20/g, "+");
  return "https://fonts.googleapis.com/css2?family=" + fam + (SINGLE_WEIGHT.has(font) ? "" : ":wght@400;500;600;700") + "&display=swap";
}

/** Ensure a Google Fonts stylesheet for font is present exactly once. */
export function loadFont(font: string) {
  if (!font) return;
  const id = "gf-" + font.replace(/\W+/g, "-").toLowerCase();
  if (document.getElementById(id)) return;
  const link = document.createElement("link");
  link.id = id;
  link.rel = "stylesheet";
  link.href = fontHref(font);
  document.head.appendChild(link);
}

function safeUrl(u: string): string {
  return /^(https:\/\/|data:image\/)/.test(u) ? u.replace(/["\\\n\r]/g, "") : "";
}

/** Sanitise founder CSS: no closing tags, no remote @import, scoped under .sp-root via CSS nesting. */
export function scopedCustomCss(css: string): string {
  const clean = (css || "")
    .replace(/<\/?\s*style/gi, "")
    .replace(/@import[^;]*;?/gi, "")
    .replace(/expression\s*\(/gi, "")
    .slice(0, 20_000);
  return clean.trim() ? ".sp-root {\n" + clean + "\n}" : "";
}

const NOISE_SVG =
  "data:image/svg+xml," +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' width='180' height='180'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='3' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 .5 0 0 0 0 .5 0 0 0 0 .5 0 0 0 1 0'/></filter><rect width='100%' height='100%' filter='url(#n)'/></svg>",
  );

/** CSS background for the page layer, per background mode. */
export function backgroundCss(r: ResolvedTheme): string {
  const bg = r.bg;
  switch (r.bgStyle) {
    case "gradient": {
      const stops = r.bgGradientMidEnabled ? [r.bg, r.bgGradientMid, r.bgGradientEnd] : [r.bg, r.bgGradientEnd];
      return "linear-gradient(" + r.bgGradientAngle + "deg, " + stops.join(", ") + ")";
    }
    case "mesh": {
      const a = r.meshIntensity / 100;
      return [
        "radial-gradient(60% 55% at 12% 8%, " + rgba(r.meshColor1, a) + ", transparent 70%)",
        "radial-gradient(50% 50% at 88% 18%, " + rgba(r.meshColor2, a * 0.9) + ", transparent 70%)",
        "radial-gradient(65% 55% at 50% 100%, " + rgba(r.meshColor3, a * 0.8) + ", transparent 72%)",
        bg,
      ].join(", ");
    }
    case "grid": {
      const c = rgba(r.gridColor, r.gridOpacity / 100);
      const s = r.gridSize + "px " + r.gridSize + "px";
      return "linear-gradient(" + c + " 1px, transparent 1px) 0 0 / " + s + ", linear-gradient(90deg, " + c + " 1px, transparent 1px) 0 0 / " + s + ", " + bg;
    }
    case "dots": {
      const c = rgba(r.dotColor, r.dotOpacity / 100);
      const s = r.dotSpacing + "px " + r.dotSpacing + "px";
      return "radial-gradient(" + c + " 1.4px, transparent 1.8px) 0 0 / " + s + ", " + bg;
    }
    case "image": {
      const u = safeUrl(r.bgImage);
      if (!u) return bg;
      const fit = r.bgImageFit === "repeat" ? "0 0 / auto repeat" : "center / " + r.bgImageFit + " no-repeat";
      return 'url("' + u + '") ' + fit + ", " + bg;
    }
    default:
      return bg;
  }
}

function layer(root: HTMLElement, cls: string): HTMLDivElement {
  let el = root.querySelector<HTMLDivElement>(":scope > ." + cls);
  if (!el) {
    el = document.createElement("div");
    el.className = cls;
    el.setAttribute("aria-hidden", "true");
    const page = root.querySelector(":scope > .sp-page");
    root.insertBefore(el, page);
  }
  return el;
}

/** Apply a theme to a portal root via CSS custom properties, data attributes and background layers. */
export function applyTheme(root: HTMLElement, t: Theme) {
  const r = resolveTheme(t);
  loadFont(r.font);
  const vars: Record<string, string> = {
    "--sp-bg": r.bg,
    "--sp-surface": r.surface,
    "--sp-primary": r.primary,
    "--sp-secondary": r.secondary,
    "--sp-text": r.text,
    "--sp-muted": r.muted,
    "--sp-font": "'" + r.font.replace(/'/g, "") + "', system-ui, sans-serif",
    "--sp-radius": r.radius + "px",
    "--sp-hero-h": r.heroHeight + "px",
    "--sp-overlay": String(r.heroOverlay),
    "--sp-hero-tint": rgba(r.heroOverlayColor, r.heroOverlay),
    "--sp-card-bg": rgba(r.surface, r.surfaceOpacity / 100),
    "--sp-card-elev": r.surfaceElevated,
    "--sp-border": r.borderColor,
    "--sp-blur": r.glassBlur + "px",
    "--sp-btn-bg": r.buttonPrimaryBg,
    "--sp-btn-text": r.buttonPrimaryText,
    "--sp-btn2-bg": r.buttonSecondaryBg,
    "--sp-btn2-text": r.buttonSecondaryText,
    "--sp-danger": r.dangerColor,
    "--sp-heading": r.headingColor,
    "--sp-reward": r.rewardColor,
    "--sp-badge-bg": r.badgeBg,
    "--sp-badge-text": r.badgeText,
    "--sp-pill-bg": r.pillBg,
    "--sp-pill-text": r.pillText,
  };
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.dataset.card = r.cardStyle;
  root.dataset.bg = r.bgStyle === "image" && !safeUrl(r.bgImage) ? "solid" : r.bgStyle;
  root.dataset.btn = r.buttonStyle;
  root.dataset.preset = r.preset;
  root.dataset.noise = r.noiseEnabled ? "on" : "off";
  root.dataset.logoShape = r.logoShape;

  let style = root.querySelector<HTMLStyleElement>(":scope > style.sp-custom");
  if (!style) {
    style = document.createElement("style");
    style.className = "sp-custom";
    root.prepend(style);
  }
  style.textContent = scopedCustomCss(r.customCss);

  const isImage = root.dataset.bg === "image";
  const bgLayer = layer(root, "sp-bg-layer");
  bgLayer.style.background = backgroundCss(r);
  const blur = isImage ? r.bgImageBlur : 0;
  bgLayer.style.filter = blur ? "blur(" + blur + "px)" : "none";
  bgLayer.style.inset = blur ? -blur * 2 + "px" : "0";

  const tint = layer(root, "sp-bg-tint");
  tint.style.display = isImage ? "block" : "none";
  tint.style.background = rgba(r.bgOverlayColor, r.bgOverlayOpacity / 100);

  const noise = layer(root, "sp-noise");
  noise.style.display = r.noiseEnabled ? "block" : "none";
  noise.style.opacity = String(r.noiseOpacity / 100);
  noise.style.backgroundImage = 'url("' + NOISE_SVG + '")';
}

export function bannerCss(t: Theme): string {
  const b = safeUrl(t.bannerUrl);
  return b ? 'url("' + b + '")' : "";
}

/** Monogram logo when the founder hasn't uploaded one. */
export function monogramText(name: string, t: Theme): string {
  const custom = [...(t.logoText ?? "").trim()].slice(0, 3).join("");
  return (custom || [...name.trim()][0] || "O").toUpperCase().replace(/[<>&"']/g, "");
}

export function monogram(name: string, t: Theme): string {
  const letter = monogramText(name, t);
  const size = [...letter].length >= 3 ? 28 : [...letter].length === 2 ? 36 : 46;
  const svg =
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 96 96'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='" +
    t.primary +
    "'/><stop offset='1' stop-color='" +
    t.secondary +
    "'/></linearGradient></defs><rect width='96' height='96' fill='url(#g)'/><text x='48' y='" + (48 + size * 0.35) + "' font-size='" + size + "' font-family='Arial' font-weight='700' text-anchor='middle' fill='" +
    t.bg +
    "'>" +
    letter +
    "</text></svg>";
  return "data:image/svg+xml," + encodeURIComponent(svg);
}

export function logoSrc(name: string, t: Theme): string {
  return safeUrl(t.logoUrl) || monogram(name, t);
}
