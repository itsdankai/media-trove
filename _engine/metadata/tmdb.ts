// Movies and shows from TMDB (themoviedb.org). Needs a free key in TMDB_API_KEY:
// either the v3 "API Key" or the v4 "Read Access Token" (starts with eyJ).
// Attribution required by TMDB's terms is shown in the app footer.

import { cinemetaSeasons } from "./cinemeta.ts";
import {
  type Episode,
  lookupError,
  type MediaInfo,
  type MediaKind,
  type MetadataProvider,
  makeKey,
  ProviderUnavailable,
  parseKey,
  type SearchResult,
  type Season,
  sameTitle,
  yearOf,
} from "./types.ts";

const api = "https://api.themoviedb.org/3";
const img = (path: string | null | undefined, size = "w342") =>
  path ? `https://image.tmdb.org/t/p/${size}${path}` : null;
const tmdbType = (kind: MediaKind) => (kind === "movie" ? "movie" : "tv");
/** Bumped when details gain fields; rows cached with an older version are fetched again (library.ts). */
export const META_VERSION = 4; // 4: releaseDate and voteCount (2026-10-07). Shows' cinemetaSeasons: library.ts refreshStale

// biome-ignore lint/suspicious/noExplicitAny: TMDB responses are loosely typed JSON
type Json = any;

export function tmdbProvider(apiKey = process.env.TMDB_API_KEY, fetchFn: typeof fetch = fetch): MetadataProvider {
  async function get(path: string, params: Record<string, string> = {}): Promise<Json> {
    if (!apiKey) throw new ProviderUnavailable("TMDB_API_KEY is not set. Add a free key from themoviedb.org to .env.");
    const bearer = apiKey.startsWith("eyJ");
    const qs = new URLSearchParams({ ...params, ...(bearer ? {} : { api_key: apiKey }) });
    const res = await fetchFn(`${api}${path}?${qs}`, {
      headers: bearer ? { Authorization: `Bearer ${apiKey}` } : {},
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401) throw new ProviderUnavailable("TMDB rejected the key in TMDB_API_KEY.");
    if (!res.ok) throw lookupError(`TMDB ${path} returned ${res.status}`, res.status);
    return res.json();
  }

  const toResult = (kind: MediaKind, r: Json): SearchResult => ({
    key: makeKey("tmdb", kind, r.id),
    kind,
    title: r.title ?? r.name,
    year: yearOf(r.release_date ?? r.first_air_date),
    poster: img(r.poster_path),
    overview: r.overview || null,
  });

  return {
    kinds: ["movie", "show"],

    async resolve(ref) {
      if (ref.kind === "audiobook") return null;
      if (ref.tmdb) return makeKey("tmdb", ref.kind, ref.tmdb);
      const external = ref.imdb ? ["imdb_id", ref.imdb] : ref.tvdb ? ["tvdb_id", String(ref.tvdb)] : null;
      if (external) {
        const r = await get(`/find/${external[1]}`, { external_source: external[0] });
        const hit = (ref.kind === "movie" ? r.movie_results : r.tv_results)?.[0];
        if (hit) return makeKey("tmdb", ref.kind, hit.id);
      }
      if (!ref.title) return null;
      const year = ref.year ? { [ref.kind === "movie" ? "year" : "first_air_date_year"]: String(ref.year) } : {};
      const data = await get(`/search/${tmdbType(ref.kind)}`, { query: ref.title, ...year });
      const hit = (data.results as Json[]).find((x) => sameTitle(x.title ?? x.name, ref.title as string));
      return hit ? makeKey("tmdb", ref.kind, hit.id) : null;
    },

    async collection(id) {
      const r = await get(`/collection/${id}`);
      return {
        name: r.name as string,
        parts: (r.parts as Json[]).map((p) => ({
          ...toResult("movie", p),
          releaseDate: (p.release_date as string) || null,
        })),
      };
    },

    async findEpisode(imdb) {
      const r = await get(`/find/${imdb}`, { external_source: "imdb_id" });
      const e = r.tv_episode_results?.[0];
      return e ? { key: makeKey("tmdb", "show", e.show_id), season: e.season_number, episode: e.episode_number } : null;
    },

    async search(kind, q) {
      const data = await get(`/search/${tmdbType(kind)}`, { query: q, include_adult: "false" });
      return (data.results as Json[]).slice(0, 20).map((r) => toResult(kind, r));
    },

    async details(key): Promise<MediaInfo> {
      const { kind, id } = parseKey(key);
      const r = await get(`/${tmdbType(kind)}/${id}`, { append_to_response: "external_ids" });
      const genres = normalizeGenres((r.genres as Json[]).map((g) => g.name as string));
      const base = { ...toResult(kind, r), genres };
      // Other services' ids, so writing back to an app can name the title its way (Stremio uses IMDb).
      const ids = {
        imdb: r.external_ids?.imdb_id || null,
        tvdb: r.external_ids?.tvdb_id ?? null,
        // For filters and the Anime section (phase 7). Anime = animated and originally Japanese.
        rating: typeof r.vote_average === "number" && r.vote_count > 0 ? Math.round(r.vote_average * 10) / 10 : null,
        voteCount: typeof r.vote_count === "number" ? r.vote_count : null, // weighs the rating when sorting by it
        releaseDate: (r.release_date || r.first_air_date || null) as string | null, // "Newest release" sorts by this
        originalLanguage: r.original_language ?? null,
        anime: genres.includes("Animation") && r.original_language === "ja",
        metaVersion: META_VERSION,
      };
      if (kind === "movie") {
        // The franchise it belongs to, so the calendar can show the next one coming out.
        const c = r.belongs_to_collection;
        const collection = c?.id ? { id: c.id as number, name: c.name as string } : null;
        return {
          ...base,
          extra: { ...ids, collection, runtime: r.runtime ?? null, backdrop: img(r.backdrop_path, "w1280") },
        };
      }
      const seasons: Season[] = (r.seasons as Json[])
        .filter((s) => s.season_number > 0) // season 0 is specials; left out of totals
        .map((s) => ({
          number: s.season_number,
          name: s.name,
          episodeCount: s.episode_count,
          airDate: s.air_date ?? null,
        }));
      const next = r.next_episode_to_air;
      return {
        ...base,
        extra: {
          ...ids,
          backdrop: img(r.backdrop_path, "w1280"),
          seasons,
          // Stremio/Nuvio's season sizes, to line their episode numbers up with TMDB's (cinemeta.ts).
          cinemetaSeasons: await cinemetaSeasons(ids.imdb, fetchFn),
          totalEpisodes: seasons.reduce((n, s) => n + s.episodeCount, 0),
          airedEpisodes: airedCount(seasons, r.last_episode_to_air),
          status: r.status ?? null,
          nextEpisode: next
            ? { season: next.season_number, number: next.episode_number, airDate: next.air_date }
            : null,
        },
      };
    },

    async season(key, n): Promise<Episode[]> {
      const { id } = parseKey(key);
      const r = await get(`/tv/${id}/season/${n}`);
      return (r.episodes as Json[]).map((e) => ({
        season: n,
        number: e.episode_number,
        name: e.name,
        airDate: e.air_date ?? null,
        still: img(e.still_path, "w300"),
      }));
    },
  };
}

/**
 * TMDB names TV genres differently from movie genres ("Action & Adventure" vs "Action", "Adventure").
 * Splitting the combined TV names gives both pages the same genre list.
 */
const SPLIT_GENRES: Record<string, string[]> = {
  "Action & Adventure": ["Action", "Adventure"],
  "Sci-Fi & Fantasy": ["Science Fiction", "Fantasy"],
  "War & Politics": ["War", "Politics"],
};
export const normalizeGenres = (names: string[]) => [...new Set(names.flatMap((g) => SPLIT_GENRES[g] ?? [g]))];

/** Episodes out so far: every episode before the last aired one, by season order. */
function airedCount(seasons: Season[], last: Json) {
  if (!last) return 0;
  return seasons.reduce((n, s) => {
    if (s.number < last.season_number) return n + s.episodeCount;
    if (s.number === last.season_number) return n + last.episode_number;
    return n;
  }, 0);
}
