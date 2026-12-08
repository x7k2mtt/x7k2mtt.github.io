// «Спортивный тёмный» on top of the Telegram theme: the light/dark base (background, text,
// secondary background, hint) comes from Telegram.WebApp.themeParams, our own accent goes over
// it. Outside Telegram the base follows prefers-color-scheme. Pure, so it is unit-tested.
//
// Every text color is checked against both backgrounds it sits on (page and card) and nudged
// toward black or white until it reaches 4.5:1, so a pale theme hint_color stays readable.

/** @typedef {"dark" | "light"} Scheme */
/** @typedef {Record<string, string | undefined>} ThemeParams */

/**
 * Accent fill and the text on it (v1.1 design). Light is #237A32, not the first draft's #2E9E3F:
 * white on #2E9E3F is only 3.46:1, white on #237A32 is 5.38:1.
 */
export const ACCENT = /** @type {const} */ ({
  dark: { fill: "#43A047", text: "#0B0F0A" },
  light: { fill: "#237A32", text: "#FFFFFF" },
});

/** Base colors when there is no Telegram theme (browser, ?mock=1). */
const BASE = /** @type {const} */ ({
  dark: { bg: "#0E1210", secondaryBg: "#1A201C", text: "#F2F5F0", hint: "#9AA39C" },
  light: { bg: "#FFFFFF", secondaryBg: "#F1F3F0", text: "#0B0F0A", hint: "#5F6B62" },
});

/** The accent used as text (active tab, links): readable on the page background. */
const INK = /** @type {const} */ ({ dark: "#43A047", light: "#237A32" });
const DANGER = /** @type {const} */ ({ dark: "#FF6B6B", light: "#C62828" });

export const MIN_TEXT_CONTRAST = 4.5;

/**
 * @param {string | undefined} hex "#rgb" or "#rrggbb"
 * @returns {[number, number, number] | null}
 */
export function parseHex(hex) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex ?? "").trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

/** @param {[number, number, number]} rgb @returns {string} "#rrggbb" */
function toHex(rgb) {
  return "#" + rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
}

/** WCAG relative luminance. @param {[number, number, number]} rgb */
function luminance(rgb) {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * WCAG contrast ratio of two colors (1..21).
 * @param {string} a
 * @param {string} b
 */
export function contrast(a, b) {
  const la = luminance(/** @type {[number, number, number]} */ (parseHex(a)));
  const lb = luminance(/** @type {[number, number, number]} */ (parseHex(b)));
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * `a` moved toward `b` by `t` (0..1).
 * @param {string} a
 * @param {string} b
 * @param {number} t
 */
export function mix(a, b, t) {
  const x = /** @type {[number, number, number]} */ (parseHex(a));
  const y = /** @type {[number, number, number]} */ (parseHex(b));
  return toHex(/** @type {[number, number, number]} */ (x.map((v, i) => v + (y[i] - v) * t)));
}

/**
 * `fg` unchanged when it reaches `min` against every background, else moved toward black (light
 * backgrounds) or white (dark ones) just enough.
 * @param {string} fg
 * @param {string[]} bgs
 * @param {number} [min]
 * @returns {string} "#rrggbb"
 */
export function ensureContrast(fg, bgs, min = MIN_TEXT_CONTRAST) {
  const ok = (/** @type {string} */ c) => bgs.every((bg) => contrast(c, bg) >= min);
  const start = toHex(/** @type {[number, number, number]} */ (parseHex(fg)));
  if (ok(start)) return start;
  const lum = luminance(/** @type {[number, number, number]} */ (parseHex(bgs[0])));
  const target = lum > 0.18 ? "#000000" : "#ffffff";
  for (let t = 0.05; t < 1; t += 0.05) {
    const c = mix(start, target, t);
    if (ok(c)) return c;
  }
  return target;
}

/**
 * Light or dark: Telegram's colorScheme when Telegram sent a theme, else the system setting.
 * @param {{ colorScheme?: string, themeParams?: ThemeParams } | undefined} tg
 * @param {boolean} prefersDark
 * @returns {Scheme}
 */
export function schemeOf(tg, prefersDark) {
  if (parseHex(tg?.themeParams?.bg_color)) return tg?.colorScheme === "dark" ? "dark" : "light";
  return prefersDark ? "dark" : "light";
}

/**
 * CSS custom properties for the page.
 * @param {Scheme} scheme
 * @param {ThemeParams} [params] Telegram themeParams; ignored without a valid bg_color
 * @returns {Record<string, string>}
 */
export function themeVars(scheme, params = {}) {
  const base = BASE[scheme];
  const tg = parseHex(params.bg_color) ? params : {};
  /** @param {string | undefined} v @param {string} fallback */
  const pick = (v, fallback) => (parseHex(v) ? /** @type {string} */ (v) : fallback);
  const bg = pick(tg.bg_color, base.bg);
  let secondaryBg = pick(tg.secondary_bg_color, base.secondaryBg);
  // Cards must stand out from the page even when a theme gives both the same color.
  if (contrast(bg, secondaryBg) < 1.08) {
    secondaryBg = mix(bg, scheme === "dark" ? "#ffffff" : "#000000", 0.07);
  }
  const text = ensureContrast(pick(tg.text_color, base.text), [bg, secondaryBg]);
  const surfaces = [bg, secondaryBg];
  return {
    "--bg": bg,
    "--secondary-bg": secondaryBg,
    "--text": text,
    "--hint": ensureContrast(pick(tg.hint_color, base.hint), surfaces),
    "--accent": ACCENT[scheme].fill,
    "--accent-text": ACCENT[scheme].text,
    "--accent-ink": ensureContrast(INK[scheme], surfaces),
    "--danger": ensureContrast(DANGER[scheme], surfaces),
    "--separator": mix(secondaryBg, text, 0.12),
    "--field-bg": bg,
    "--overlay-bg": mix(bg, text, 0.85),
    "--overlay-text": bg,
  };
}
