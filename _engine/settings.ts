import type { Db } from "./db.ts";
import { settings } from "./db.ts";
import { DEFAULT_THRESHOLD } from "./events.ts";

export type Settings = {
  watchedThreshold: number; // 0.5..1 — progress at or above this counts as watched (sync rule 3)
  setupComplete: boolean;
  /**
   * Shows: "Caught up" (rather than Completed) when you've seen every aired episode and the next one
   * airs within this many days. 0 = any time, however far off (builder, 2026-10-06: Silo's next
   * season was 9 months away).
   */
  caughtUpDays: number;
  /**
   * A saved title stays on the Watchlist until its progress bar reaches this (0..0.9), so a movie started and
   * dropped after ten minutes isn't lost (builder, 2026-10-09). 0 = leave as soon as anything is watched.
   */
  watchlistUntil: number;
  /** Posters with scores drawn on: RPDB for movies and shows (needs RPDB_API_KEY), the community score for anime. */
  ratingPosters: boolean;
  /** Settings → Appearance (2026-10-08): a colour theme and the effects switched on (DUWOP, app/src/lib/theme.ts). */
  theme: string;
  effects: string[];
  amoled: boolean; // true black backgrounds for OLED screens (dark themes)
  font: string; // app/src/lib/theme.ts fonts
  palette?: { nh: number; nc: number; ph: number; gh: number }; // the "custom" theme's rolled colours
  /** The header's Sun / Moon switch (DUWOP ModeToggle); unset = dark, as before 2026-11-29. */
  mode?: "light" | "dark" | "system";
  /** The one-look themes the switch last left on each side, so the other button brings them back. */
  lightTheme?: string;
  darkTheme?: string;
};

const defaults: Settings = {
  watchedThreshold: DEFAULT_THRESHOLD,
  setupComplete: false,
  caughtUpDays: 90,
  watchlistUntil: 0.25,
  ratingPosters: true,
  theme: "duskwood",
  effects: ["underglow", "ambient"],
  amoled: false,
  font: "inter",
};

export function getSettings(db: Db): Settings {
  const rows = db.select().from(settings).all();
  return { ...defaults, ...Object.fromEntries(rows.map((r) => [r.key, r.value])) };
}

export function updateSettings(db: Db, patch: Partial<Settings>) {
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
  }
  return getSettings(db);
}
