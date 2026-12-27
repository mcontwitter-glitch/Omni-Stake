import type { Theme } from "../../shared/schema.ts";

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

/** Apply a theme to a portal root via CSS custom properties + data attributes. */
export function applyTheme(root: HTMLElement, t: Theme) {
  loadFont(t.font);
  const s = root.style;
  s.setProperty("--sp-bg", t.bg);
  s.setProperty("--sp-surface", t.surface);
  s.setProperty("--sp-primary", t.primary);
  s.setProperty("--sp-secondary", t.secondary);
  s.setProperty("--sp-text", t.text);
  s.setProperty("--sp-muted", t.muted);
  s.setProperty("--sp-font", "'" + t.font.replace(/'/g, "") + "', system-ui, sans-serif");
  s.setProperty("--sp-radius", t.radius + "px");
  s.setProperty("--sp-hero-h", t.heroHeight + "px");
  s.setProperty("--sp-overlay", String(t.heroOverlay));
  const bgImg = safeUrl(t.bgImage);
  s.setProperty("--sp-bg-image", bgImg ? 'url("' + bgImg + '")' : "none");
  root.dataset.card = t.cardStyle;
  root.dataset.bg = t.bgStyle === "image" && !bgImg ? "gradient" : t.bgStyle;
  root.dataset.preset = t.preset;
  let style = root.querySelector<HTMLStyleElement>(":scope > style.sp-custom");
  if (!style) {
    style = document.createElement("style");
    style.className = "sp-custom";
    root.prepend(style);
  }
  style.textContent = scopedCustomCss(t.customCss);
}

export function bannerCss(t: Theme): string {
  const b = safeUrl(t.bannerUrl);
  return b ? 'url("' + b + '")' : "";
}

/** Monogram logo when the founder hasn't uploaded one. */
export function monogram(name: string, t: Theme): string {
  const letter = (name.trim()[0] || "B").toUpperCase().replace(/[<>&"]/g, "");
  const svg =
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 96 96'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='" +
    t.primary +
    "'/><stop offset='1' stop-color='" +
    t.secondary +
    "'/></linearGradient></defs><rect width='96' height='96' rx='24' fill='url(#g)'/><text x='48' y='63' font-size='46' font-family='Arial' font-weight='700' text-anchor='middle' fill='" +
    t.bg +
    "'>" +
    letter +
    "</text></svg>";
  return "data:image/svg+xml," + encodeURIComponent(svg);
}

export function logoSrc(name: string, t: Theme): string {
  return safeUrl(t.logoUrl) || monogram(name, t);
}
