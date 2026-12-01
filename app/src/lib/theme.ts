import { duwopConfig } from "./duwop-config";

export type Theme = {
  id: string;
  name: string;
  note: string;
  /** true / false for a fixed look; "both" for themes with a light and a dark look (the mode picks). */
  dark: boolean | "both";
  /** Font id this theme looks best with. A picker can offer it; applyLook never forces it. */
  font?: string;
  /** Effect ids this theme looks best with. */
  effects?: string[];
  /** A Google Fonts family for page titles (.fx-title), loaded with the theme. */
  display?: string;
  /** Where it sits in the picker (lower first). */
  order?: number;
};

export type Effect = {
  id: string;
  name: string;
  note: string;
  /** Where it sits in the picker (lower first). */
  order?: number;
  /** true: switching themes keeps it on (popcorn and the like aren't part of any theme's look). */
  keep?: boolean;
};

/** The theme every app has: Duskwood, light and dark. Every other theme is an add-on item (2026-11-29). */
export const themes: Theme[] = [
  {
    id: "duskwood",
    name: "Duskwood",
    note: "Gold on deep ink, or ink on warm paper. The house look.",
    dark: "both",
    order: 0,
  },
];

// Add-ons (@duwop/theme-<id>, @duwop/effect-<id>) install one file each into lib/duwop/themes/ and lib/duwop/effects/,
// and are found here by themselves: installing one is all it takes, deleting its files takes it out. Each file exports
// a Theme or Effect (or a list of them). Themes load first, so their CSS sits before the effects' (as it always has).
const themeFiles = import.meta.glob("./duwop/themes/*.ts", { eager: true });
const effectFiles = import.meta.glob("./duwop/effects/*.ts", { eager: true });

type Entry = { id: string; name: string; order?: number };
const entries = <T extends Entry>(files: Record<string, unknown>): T[] =>
  Object.values(files)
    .flatMap((file) => Object.values(file as object))
    .flatMap((v) => (Array.isArray(v) ? v : [v]))
    .filter((v): v is T => typeof v?.id === "string" && typeof v?.name === "string")
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
/** First of each id wins, so an add-on listed twice (installed and in the config) shows once. */
const once = <T extends { id: string }>(list: T[]) => list.filter((x, i) => list.findIndex((y) => y.id === x.id) === i);

/** Every installed effect (add-on items), in picker order. */
export const effects: Effect[] = entries<Effect>(effectFiles);

/** The installed effects plus this app's own (extraEffects in duwop-config), for the picker. */
export const allEffects: Effect[] = once([...effects, ...(duwopConfig.extraEffects ?? [])]);

/** Duskwood, the installed add-on themes, and this app's own packs (extraThemes in duwop-config, e.g. @duwop/gods). */
export const allThemes: Theme[] = once([...themes, ...entries<Theme>(themeFiles), ...(duwopConfig.extraThemes ?? [])]);

/** Fonts from Google Fonts, loaded only when picked. Inter is the default; System needs no download. */
export const fonts = [
  // adjust: a font-size-adjust value that gives each font about the same text width as Inter, so switching
  // fonts never reshapes the layout (measured in Chromium; JetBrains Mono was 19% wider, Outfit 9% narrower).
  {
    id: "inter",
    name: "Inter",
    family: "Inter",
    adjust: 0,
    note: "The default. Clean and neutral.",
  },
  {
    id: "system",
    name: "System",
    family: "",
    adjust: 0.539,
    note: "Your device's own font. Nothing to download.",
  },
  {
    id: "outfit",
    name: "Outfit",
    family: "Outfit",
    adjust: 0.521,
    note: "Round and friendly.",
  },
  {
    id: "spacegrotesk",
    name: "Space Grotesk",
    family: "Space Grotesk",
    adjust: 0.481,
    note: "Techy, a bit quirky.",
  },
  {
    id: "lexend",
    name: "Lexend",
    family: "Lexend",
    adjust: 0.525,
    note: "Wide and easy to read.",
  },
  {
    id: "atkinson",
    name: "Atkinson Hyperlegible",
    family: "Atkinson Hyperlegible",
    adjust: 0.537,
    note: "Made for low vision.",
  },
  {
    id: "nunito",
    name: "Nunito",
    family: "Nunito",
    adjust: 0.505,
    note: "Soft rounded ends.",
  },
  {
    id: "jetbrains",
    name: "JetBrains Mono",
    family: "JetBrains Mono",
    adjust: 0.466,
    note: "Monospace, for the nerds.",
  },
  {
    id: "pixelify",
    name: "Pixelify Sans",
    family: "Pixelify Sans",
    adjust: 0.453,
    note: "Chunky pixels, 8-bit style.",
  },
  {
    id: "chakra",
    name: "Chakra Petch",
    family: "Chakra Petch",
    adjust: 0.529,
    note: "Squared-off, sci-fi HUD.",
  },
] as const;

/**
 * The look after picking a theme: its own font and effects, or the defaults when it has none. A font another
 * theme brought along goes back to the default; one the person picked themselves stays. (Builder 2026-10-10:
 * themes should look the part without a separate "Use them" step.) Effects this app hasn't installed are left out.
 */
export function lookForTheme(id: string, look: Look): Look {
  const theme = allThemes.find((t) => t.id === id) ?? themes[0];
  const themeFonts = new Set(allThemes.map((t) => t.font).filter(Boolean));
  const font = theme.font ?? (themeFonts.has(look.font) ? duwopConfig.defaultLook.font : look.font);
  const installed = (e: string) => allEffects.some((x) => x.id === e);
  // Add-on effects that aren't part of any theme's look (popcorn and the like) stay on across theme switches.
  const kept = (e: string) =>
    effects.some((x) => x.id === e && x.keep) || !!duwopConfig.extraEffects?.some((x) => x.id === e);
  const own = (theme.effects ?? duwopConfig.defaultLook.effects).filter(installed);
  return {
    ...look,
    theme: theme.id,
    font,
    effects: [...new Set([...own, ...look.effects.filter(kept)])],
  };
}

const googleFont = (family: string) =>
  `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:wght@400;500;600;700&display=swap`;

/** A rolled palette: neutral hue and chroma, accent hue, second-glow hue. */
export type Palette = { nh: number; nc: number; ph: number; gh: number };

/** light / dark / system, for themes with both looks. System follows the device and updates live (a config's
 *  defaultLook may use it; the header switch only sets light or dark). */
export type Mode = "light" | "dark" | "system";

export type Look = {
  theme: string;
  effects: string[];
  amoled: boolean;
  font: string;
  palette?: Palette;
  mode?: Mode;
  /** The one-look themes the Sun/Moon switch last left on each side, so the other button brings them back. */
  lightTheme?: string;
  darkTheme?: string;
};

const prefersDark = () => typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;

/** Whether a theme shows dark under a mode. Fixed themes ignore the mode; "both" themes follow it (default: dark). */
export const isDark = (theme: Theme, mode: Mode = "dark") =>
  theme.dark !== "both" ? theme.dark : mode === "system" ? prefersDark() : mode === "dark";

/** The themes this app lets users pick (lib/duwop-config.ts). */
export const allowedThemes = () =>
  duwopConfig.themes === "all" ? allThemes : allThemes.filter((t) => duwopConfig.themes.includes(t.id));

export type Side = "light" | "dark";

/** Which side of the Sun/Moon switch a look shows now. */
export const sideOf = (look: Look): Side => {
  const theme = allThemes.find((t) => t.id === look.theme) ?? themes[0];
  return isDark(theme, look.mode) ? "dark" : "light";
};

const canShow = (t: Theme, side: Side) => t.dark === "both" || t.dark === (side === "dark");

/**
 * The look the Sun (light) or Moon (dark) button paints, or null when no allowed theme can show that side
 * (builder 2026-11-29: the Sun/Moon switch on every app). A theme with both looks just changes mode. A one-look
 * theme (Ember is dark only) jumps to the theme last left on the other side, else Daylight (light) or the app's
 * default theme (dark), else the first allowed theme that can show it; the theme it leaves is remembered on the look.
 */
export function lookForSide(look: Look, side: Side): Look | null {
  const theme = allThemes.find((t) => t.id === look.theme) ?? themes[0];
  if (theme.dark === "both") return { ...look, mode: side };
  if (canShow(theme, side)) return look;
  const allowed = allowedThemes();
  const ok = (id: string | undefined) => allowed.find((t) => t.id === id && canShow(t, side));
  const target =
    ok(side === "light" ? look.lightTheme : look.darkTheme) ??
    ok(side === "light" ? "daylight" : duwopConfig.defaultLook.theme) ??
    allowed.find((t) => t.dark === (side === "dark")) ??
    allowed.find((t) => canShow(t, side));
  if (!target) return null;
  const left = side === "light" ? { darkTheme: theme.id } : { lightTheme: theme.id };
  return { ...lookForTheme(target.id, { ...look, ...left }), mode: side };
}

/** A random, readable palette for the "custom" theme: any neutral hue, an accent on the opposite side of
 *  the wheel, lightness and chroma kept in the range every other dark theme uses. */
export function rollPalette(): Palette {
  const nh = Math.round(Math.random() * 360);
  const ph = Math.round(nh + 120 + Math.random() * 120) % 360;
  return {
    nh,
    nc: Math.round((0.01 + Math.random() * 0.04) * 1000) / 1000,
    ph,
    gh: (ph + 40 + Math.round(Math.random() * 60)) % 360,
  };
}

/** The CSS variables a palette sets on <html>. */
export const paletteVars = (p: Palette): Record<string, string> => ({
  "--nh": String(p.nh),
  "--nc": String(p.nc),
  "--primary": `oklch(0.78 0.16 ${p.ph})`,
  "--glow2": `oklch(0.68 0.18 ${p.gh})`,
});
const PALETTE_VARS = ["--nh", "--nc", "--primary", "--glow2"];

/** Theme ids that were renamed, so looks saved under the old id keep working. duwop-boot.js has its own copy. */
export const renamedThemes: Record<string, string> = { trove: "duskwood" };
/** The app's default look, on Duskwood if its own theme isn't installed. */
const fallbackLook = (): Look => {
  const d = duwopConfig.defaultLook;
  return allThemes.some((t) => t.id === d.theme) ? d : { ...d, theme: themes[0].id };
};

/** A saved look made for this app as it is now: a renamed theme takes its new id; a theme this app doesn't have
 *  (an add-on removed, a typo) gives the default look instead; effects it doesn't have are dropped. */
export function currentLook(look: Look): Look {
  const id = renamedThemes[look.theme] ?? look.theme;
  const base = allThemes.some((t) => t.id === id) ? { ...look, theme: id } : fallbackLook();
  return {
    ...base,
    effects: base.effects.filter((e) => allEffects.some((x) => x.id === e)),
  };
}

/** Everything the boot script needs to paint a look without this module: the copy applyLook saves. */
export function paintCopy(look: Look) {
  const theme = allThemes.find((t) => t.id === look.theme) ?? themes[0];
  const font = fonts.find((f) => f.id === look.font) ?? fonts[0];
  // loadFonts: false = the app hosts its fonts itself (a strict CSP, no Google calls); only the names are set.
  const google = duwopConfig.loadFonts !== false;
  return {
    ...look,
    dark: isDark(theme, look.mode),
    both: theme.dark === "both",
    family: font.family as string,
    adjust: font.adjust as number,
    url: google && font.family ? googleFont(font.family) : "",
    vars: theme.id === "custom" && look.palette ? paletteVars(look.palette) : {},
    display: theme.display ?? "",
    // Press Start 2P has only a regular weight; asking for others fails the whole request.
    displayUrl:
      google && theme.display
        ? `https://fonts.googleapis.com/css2?family=${encodeURIComponent(theme.display)}&display=swap`
        : "",
  };
}

// What this app has installed, for the boot script: a saved look whose theme is gone paints the fallback instead
// of an unstyled page. Written on every load, so it is one visit behind after an app removes a theme.
try {
  if (typeof localStorage !== "undefined")
    localStorage.setItem(
      `${duwopConfig.storageKey}:installed`,
      JSON.stringify({
        themes: allThemes.map((t) => t.id),
        effects: allEffects.map((e) => e.id),
        fallback: paintCopy(fallbackLook()),
      }),
    );
} catch {
  // Storage blocked: the boot script then trusts the saved look.
}

const listeners = new Set<(look: Look) => void>();

// The look on the page now. When it's in system mode, a change on the device (sunset, a settings toggle) re-applies it.
let shown: Look | null = null;
if (typeof matchMedia === "function")
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (shown?.mode === "system") applyLook(shown);
  });

/** Runs fn every time applyLook runs. Returns a function that unsubscribes. */
export function onLookChange(fn: (look: Look) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The saved look, or the app's default. */
export function loadLook(): Look {
  try {
    const saved = JSON.parse(localStorage.getItem(duwopConfig.storageKey) || "null");
    if (saved?.theme && Array.isArray(saved.effects)) return currentLook(saved);
  } catch {
    // Storage blocked or bad JSON: fall through to the default.
  }
  return fallbackLook();
}

/** Puts a look on the page now, remembers it for the next load, and tells onLookChange subscribers.
 *  Returns the look as applied (the "custom" theme gains a palette if it had none). */
export function applyLook(look: Look): Look {
  look = currentLook(look);
  if (look.theme === "custom" && !look.palette) look = { ...look, palette: rollPalette() };
  const paint = paintCopy(look);
  const html = document.documentElement;

  html.dataset.theme = look.theme;
  html.dataset.fx = look.effects.join(" ");
  shown = look;
  html.classList.toggle("dark", paint.dark);
  html.toggleAttribute("data-amoled", look.amoled);
  html.style.setProperty("--app-font", paint.family ? `"${paint.family}"` : "system-ui");
  if (paint.adjust) html.style.setProperty("--app-font-adjust", String(paint.adjust));
  else html.style.removeProperty("--app-font-adjust");
  for (const v of PALETTE_VARS) html.style.removeProperty(v);
  for (const [k, v] of Object.entries(paint.vars)) html.style.setProperty(k, v);
  if (paint.display) html.style.setProperty("--app-display", `"${paint.display}"`);
  else html.style.removeProperty("--app-display");
  loadFont(paint.url);
  loadFont(paint.displayUrl, "app-display-font");

  try {
    // The boot script reads this copy, so it carries everything needed to paint without this module.
    localStorage.setItem(duwopConfig.storageKey, JSON.stringify(paint));
  } catch {
    // Private windows can refuse storage; the look still applies for this visit.
  }
  for (const fn of listeners) fn(look);
  return look;
}

function loadFont(url: string, id = "app-font") {
  let link = document.getElementById(id) as HTMLLinkElement | null;
  if (!url) return link?.remove();
  if (!link) {
    link = document.createElement("link");
    link.id = id;
    link.rel = "stylesheet";
    document.head.append(link);
  }
  if (link.href !== url) link.href = url;
}
