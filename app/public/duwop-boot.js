// DUWOP boot (@duwop/boot). Puts the saved look on <html> before the page paints, so there's no flash of
// the wrong theme. Must load as a plain blocking script in <head> (not type="module", not async/defer).
//   Vite:  <script src="/duwop-boot.js" data-key="duwop-look"></script> in index.html
//   Astro: <DuwopBoot /> in the layout's <head> (it adds this script with the app's config)
// data-key is the app's storageKey; data-default (optional) is the look for first-time visitors; data-themes and
// data-effects (optional, space-separated) are the ids the app has installed. Without them it uses the list
// lib/theme.ts saved last visit ("<key>:installed"). A saved theme the app no longer has paints the default instead.
// It reads the copy lib/theme.ts applyLook saves, which already carries everything needed to paint.
(() => {
  const me = document.currentScript;
  try {
    const data = (me && me.dataset) || {};
    const key = data.key || "duwop-look";
    const read = (k) => {
      try {
        return JSON.parse(localStorage.getItem(k) || "null");
      } catch {
        return null;
      }
    };
    const installed = read(key + ":installed") || {};
    const themes = data.themes ? data.themes.split(" ") : installed.themes;
    const effects = data.effects !== undefined ? data.effects.split(" ") : installed.effects;
    const fallback = (data.default && JSON.parse(data.default)) ||
      installed.fallback || {
        theme: "duskwood",
        effects: [],
        dark: true,
        both: true,
        mode: "dark",
      };
    let look = read(key) || fallback;
    // Renamed themes (lib/theme.ts renamedThemes): old saved ids still paint the right theme.
    const theme = look.theme && ({ trove: "duskwood" }[look.theme] || look.theme);
    if (!theme || (themes && !themes.includes(theme))) look = fallback;
    const html = document.documentElement;
    html.dataset.theme = look === fallback ? look.theme : theme;
    html.dataset.fx = (look.effects || []).filter((e) => !effects || effects.includes(e)).join(" ");
    // Themes with both looks follow the saved mode; "system" asks the device (lib/theme.ts isDark does the same).
    const mode = look.mode || "dark";
    const dark = !look.both
      ? look.dark !== false
      : mode === "system"
        ? matchMedia("(prefers-color-scheme: dark)").matches
        : mode === "dark";
    html.classList.toggle("dark", dark);
    html.toggleAttribute("data-amoled", !!look.amoled);
    if (look.family !== undefined)
      html.style.setProperty("--app-font", look.family ? '"' + look.family + '"' : "system-ui");
    if (look.adjust) html.style.setProperty("--app-font-adjust", String(look.adjust));
    for (const [k, v] of Object.entries(look.vars || {})) html.style.setProperty(k, v);
    if (look.display) html.style.setProperty("--app-display", '"' + look.display + '"');
    for (const [id, href] of [
      ["app-font", look.url],
      ["app-display-font", look.displayUrl],
    ]) {
      if (!href) continue;
      const link = document.createElement("link");
      link.id = id;
      link.rel = "stylesheet";
      link.href = href;
      document.head.append(link);
    }
  } catch {
    // Storage blocked or bad JSON: the app applies its default once it loads.
  }
})();
