// Cinemeta (Stremio's catalog) and TMDB sometimes split a show into seasons differently. Anime is the
// usual case: TMDB lists Jujutsu Kaisen as one season of 59 episodes, while Cinemeta, which Stremio and
// Nuvio number episodes by, has S1 = 24, S2 = 23, ... So the apps' "S2E1" is TMDB's "S1E25".
//
// The core keeps each show's Cinemeta season sizes (extra.cinemetaSeasons, fetched with the TMDB details)
// and converts at read time through the absolute episode number, so stored events never change.
import type { EventRow } from "../db.ts";

const CINEMETA = "https://v3-cinemeta.strem.io";

export type SeasonCount = { number: number; episodeCount: number; airDate?: string | null };
type Video = { season?: number; episode?: number; number?: number };

/** Plugins whose episode numbers are Cinemeta's (both name shows by IMDb id). */
export const CINEMETA_NUMBERED = new Set(["stremio", "nuvio"]);

/** Season sizes from Cinemeta's video list; specials (season 0) left out, like TMDB's seasons. */
export function seasonLayout(videos: Video[]): SeasonCount[] {
  const max = new Map<number, number>();
  for (const v of videos) {
    const e = v.episode ?? v.number;
    if (v.season && v.season > 0 && e && e > 0) max.set(v.season, Math.max(max.get(v.season) ?? 0, e));
  }
  return [...max].sort((a, b) => a[0] - b[0]).map(([number, episodeCount]) => ({ number, episodeCount }));
}

/** A show's Cinemeta season sizes: null when it has no IMDb id or Cinemeta doesn't know it, undefined on failure. */
export async function cinemetaSeasons(
  imdb: string | null,
  fetchFn: typeof fetch = fetch,
): Promise<SeasonCount[] | null | undefined> {
  if (!imdb) return null;
  try {
    const res = await fetchFn(`${CINEMETA}/meta/series/${imdb}.json`, { signal: AbortSignal.timeout(10_000) });
    if (res.status === 404) return null;
    if (!res.ok) return undefined;
    const r = (await res.json()) as { meta?: { videos?: Video[] } };
    const layout = seasonLayout(r.meta?.videos ?? []);
    return layout.length ? layout : null;
  } catch {
    return undefined; // tried again on the next refresh
  }
}

const real = (l: unknown) =>
  (Array.isArray(l) ? (l as SeasonCount[]) : [])
    .filter((x) => x.number > 0 && x.episodeCount > 0)
    .sort((a, b) => a.number - b.number);

/** One layout's season/episode in another, through the absolute episode number. Unknown numbers stay as they are. */
function convert(from: SeasonCount[], to: SeasonCount[], s: number, e: number): [number, number] {
  const i = from.findIndex((x) => x.number === s);
  if (i < 0 || e < 1 || e > from[i].episodeCount) return [s, e]; // not in the source's list
  let abs = e;
  for (const x of from.slice(0, i)) abs += x.episodeCount;
  for (const x of to) {
    if (abs <= x.episodeCount) return [x.number, abs];
    abs -= x.episodeCount;
  }
  return [s, e]; // past the end of the target's list (it hasn't caught up yet)
}

export type EpisodeMap = {
  /** An event's season/episode in TMDB's numbering (what the UI and watchedEpisodes use). */
  toTmdb(e: Ep): [number, number];
  /** A TMDB season/episode in Cinemeta's numbering (what Stremio and Nuvio expect). */
  toCinemeta(s: number, e: number): [number, number];
};

type Ep = Pick<EventRow, "source" | "season" | "episode">;

/**
 * Converters for a show (its media extra and events), or null when there's nothing to fix. Both must hold:
 * - The catalogs have a different number of seasons. With the same seasons the boundaries line up, and a
 *   catalog that splits one double episode in two mustn't shift every later season. TMDB seasons not on air
 *   yet don't count, since Cinemeta lists a season once it airs (no airDate field at all counts as aired).
 * - Stremio or Nuvio reported an episode TMDB's list doesn't have (JJK's S2E1). A show whose episodes all
 *   land on TMDB's list already looks right and stays as it is, however oddly the catalogs split it.
 */
export function episodeMap(extra: Record<string, unknown>, list: Ep[], now = Date.now()): EpisodeMap | null {
  const tmdb = real(extra.seasons);
  const cm = real(extra.cinemetaSeasons);
  const today = new Date(now).toISOString().slice(0, 10);
  const onAir = tmdb.filter((x) => x.airDate === undefined || (x.airDate != null && x.airDate <= today));
  if (!tmdb.length || !cm.length || onAir.length === cm.length) return null;
  const onTmdb = (s: number, e: number) => tmdb.some((x) => x.number === s && e >= 1 && e <= x.episodeCount);
  const off = list.some(
    (ev) =>
      CINEMETA_NUMBERED.has(ev.source) && ev.season != null && ev.episode != null && !onTmdb(ev.season, ev.episode),
  );
  if (!off) return null;
  return {
    toTmdb: (ev) =>
      CINEMETA_NUMBERED.has(ev.source)
        ? convert(cm, tmdb, ev.season as number, ev.episode as number)
        : [ev.season as number, ev.episode as number],
    toCinemeta: (s, e) => convert(tmdb, cm, s, e),
  };
}
