// Shows Cinemeta (Stremio, Nuvio) splits into seasons differently from TMDB (metadata/cinemeta.ts).
import { describe, expect, it } from "vitest";
import type { Manifest, PushItem } from "../plugins/_sdk/index.ts";
import { encrypt } from "./crypto.ts";
import { connections, openDb } from "./db.ts";
import { appendEvents, eventsFor, type NewEvent, project } from "./events.ts";
import { createLibrary } from "./library.ts";
import { cinemetaSeasons, episodeMap, seasonLayout } from "./metadata/cinemeta.ts";
import type { MediaInfo, MetadataProvider } from "./metadata/types.ts";
import type { PluginHost } from "./plugins/host.ts";
import { createWriteback } from "./writeback.ts";

const jjk = "tmdb-show-95479";
// TMDB numbers Jujutsu Kaisen as one long season; Cinemeta as S1 = 24, S2 = 23, S3 = 12.
const jjkExtra = {
  imdb: "tt12343534",
  seasons: [{ number: 1, name: "Season 1", episodeCount: 59, airDate: "2020-10-03" }],
  cinemetaSeasons: [
    { number: 1, episodeCount: 24 },
    { number: 2, episodeCount: 23 },
    { number: 3, episodeCount: 12 },
  ],
  airedEpisodes: 59,
  totalEpisodes: 59,
};
const day = (d: number, h = 20) => new Date(Date.UTC(2026, 9, d, h)).toISOString();
const ev = (over: Partial<NewEvent>): NewEvent => ({
  mediaKey: jjk,
  kind: "watched",
  source: "stremio",
  occurredAt: day(2),
  ...over,
});

/** The builder's JJK history: S1E1-24 and S2E1-6 watched in both apps, S2E7 started. */
function jjkHistory(): NewEvent[] {
  const out: NewEvent[] = [];
  for (const source of ["stremio", "nuvio"]) {
    for (let e = 1; e <= 24; e++) out.push(ev({ source, season: 1, episode: e, occurredAt: day(2) }));
    for (let e = 1; e <= 6; e++) out.push(ev({ source, season: 2, episode: e, occurredAt: day(3) }));
  }
  out.push(ev({ kind: "progress", progress: 0.4, season: 2, episode: 7, occurredAt: day(4) }));
  return out;
}

describe("Cinemeta season sizes", () => {
  it("are read from the video list: highest episode per season, specials left out", () => {
    const videos = [
      { season: 0, episode: 1 },
      { season: 1, episode: 1 },
      { season: 1, episode: 2 },
      { season: 2, number: 1 },
      { season: 2, episode: 3 },
    ];
    expect(seasonLayout(videos)).toEqual([
      { number: 1, episodeCount: 2 },
      { number: 2, episodeCount: 3 },
    ]);
  });

  it("are fetched by IMDb id; null when unknown, undefined when Cinemeta fails", async () => {
    const ok = (async () =>
      new Response(JSON.stringify({ meta: { videos: [{ season: 1, episode: 1 }] } }))) as unknown as typeof fetch;
    const notFound = (async () => new Response("", { status: 404 })) as unknown as typeof fetch;
    const down = (async () => {
      throw new Error("ECONNRESET");
    }) as unknown as typeof fetch;
    expect(await cinemetaSeasons("tt1", ok)).toEqual([{ number: 1, episodeCount: 1 }]);
    expect(await cinemetaSeasons("tt1", notFound)).toBeNull();
    expect(await cinemetaSeasons(null, ok)).toBeNull();
    expect(await cinemetaSeasons("tt1", down)).toBeUndefined();
  });
});

/** One Stremio episode that TMDB's list lacks: the evidence episodeMap needs before it converts anything. */
const offList = (season: number, episode: number) => [{ source: "stremio", season, episode }];

describe("episodeMap", () => {
  it("JJK: Stremio/Nuvio S2E1 is TMDB S1E25, and back", () => {
    const map = episodeMap(jjkExtra, offList(2, 1));
    expect(map?.toTmdb({ source: "stremio", season: 2, episode: 1 })).toEqual([1, 25]);
    expect(map?.toTmdb({ source: "nuvio", season: 1, episode: 24 })).toEqual([1, 24]);
    expect(map?.toTmdb({ source: "nuvio", season: 3, episode: 12 })).toEqual([1, 59]);
    expect(map?.toCinemeta(1, 25)).toEqual([2, 1]);
    expect(map?.toCinemeta(1, 48)).toEqual([3, 1]);
  });

  it("leaves MediaTrove's own marks alone (they are already TMDB numbers)", () => {
    expect(episodeMap(jjkExtra, offList(2, 1))?.toTmdb({ source: "manual", season: 1, episode: 25 })).toEqual([1, 25]);
  });

  it("TMDB splitting what Cinemeta keeps together works too (S1 = 24 vs 12 + 12)", () => {
    const map = episodeMap(
      {
        seasons: [
          { number: 1, episodeCount: 12 },
          { number: 2, episodeCount: 12 },
          { number: 3, episodeCount: 12 },
        ],
        cinemetaSeasons: [
          { number: 1, episodeCount: 24 },
          { number: 2, episodeCount: 12 },
        ],
      },
      offList(1, 13),
    );
    expect(map?.toTmdb({ source: "stremio", season: 1, episode: 13 })).toEqual([2, 1]);
    expect(map?.toTmdb({ source: "stremio", season: 2, episode: 1 })).toEqual([3, 1]);
  });

  it("nothing to do when the seasons match, or differ only in a season's size", () => {
    const seasons = [
      { number: 1, episodeCount: 10 },
      { number: 2, episodeCount: 8 },
    ];
    expect(episodeMap({ seasons, cinemetaSeasons: seasons }, offList(3, 1))).toBeNull();
    // A double episode split in two in one catalog mustn't shift every later season.
    expect(
      episodeMap(
        {
          seasons,
          cinemetaSeasons: [
            { number: 1, episodeCount: 11 },
            { number: 2, episodeCount: 8 },
          ],
        },
        offList(1, 11),
      ),
    ).toBeNull();
    expect(episodeMap({ seasons }, offList(3, 1))).toBeNull(); // Cinemeta unknown
  });

  it("catalogs that disagree but put every episode on TMDB's list are left alone (Cocomelon)", () => {
    const extra = {
      seasons: [
        { number: 1, episodeCount: 7 },
        { number: 2, episodeCount: 3 },
      ],
      cinemetaSeasons: [
        { number: 1, episodeCount: 3 },
        { number: 2, episodeCount: 3 },
        { number: 3, episodeCount: 3 },
      ],
    };
    expect(episodeMap(extra, [{ source: "nuvio", season: 2, episode: 1 }])).toBeNull();
    expect(episodeMap(extra, offList(3, 1))).not.toBeNull();
  });

  it("a TMDB season not on air yet doesn't count as a disagreement", () => {
    const extra = {
      seasons: [
        { number: 1, episodeCount: 10, airDate: "2024-01-01" },
        { number: 2, episodeCount: 8, airDate: null },
        { number: 3, episodeCount: 8, airDate: "2099-01-01" },
      ],
      cinemetaSeasons: [{ number: 1, episodeCount: 10 }],
    };
    expect(episodeMap(extra, offList(2, 1))).toBeNull();
  });
});

describe("project() with the map", () => {
  it("JJK: S2E1-6 from Stremio and Nuvio count as TMDB S1E25-30, 30 of 59, next is S1E31", () => {
    const db = openDb(":memory:");
    appendEvents(db, jjkHistory());
    const list = eventsFor(db, jjk);
    const state = project("show", list, 59, 0.9, false, episodeMap(jjkExtra, list));
    expect(state.watchedEpisodes).toHaveLength(30);
    for (let e = 25; e <= 30; e++) expect(state.watchedEpisodes).toContain(`s1e${e}`);
    expect(state.watchedEpisodes?.some((t) => t.startsWith("s2"))).toBe(false);
    expect(state.current).toMatchObject({ season: 1, episode: 31 });
  });

  it("without the map it stays as before (the bug: 24 of 59 on TMDB's list)", () => {
    const db = openDb(":memory:");
    appendEvents(db, jjkHistory());
    const state = project("show", eventsFor(db, jjk), 59);
    expect(state.watchedEpisodes?.filter((t) => t.startsWith("s1e"))).toHaveLength(24);
  });

  it("a show whose seasons match is unchanged", () => {
    const db = openDb(":memory:");
    const key = "tmdb-show-1";
    const seasons = [
      { number: 1, episodeCount: 10 },
      { number: 2, episodeCount: 8 },
    ];
    appendEvents(db, [
      ev({ mediaKey: key, season: 1, episode: 10 }),
      ev({ mediaKey: key, source: "nuvio", season: 2, episode: 3 }),
    ]);
    const list = eventsFor(db, key);
    const mapped = project("show", list, 18, 0.9, false, episodeMap({ seasons, cinemetaSeasons: seasons }, list));
    expect(mapped).toEqual(project("show", list, 18));
    expect(mapped.watchedEpisodes).toEqual(["s1e10", "s2e3"]);
  });
});

describe("write-back with the map", () => {
  const KEY = Buffer.alloc(32, 7);

  function setup(pluginId: string, extra: Record<string, unknown> = jjkExtra, syncMode: "add" | "full" = "add") {
    const info: MediaInfo = {
      key: jjk,
      kind: "show",
      title: "JUJUTSU KAISEN",
      year: 2020,
      poster: null,
      overview: null,
      genres: [],
      extra,
    };
    const provider: MetadataProvider = { kinds: ["show"], search: async () => [], details: async () => info };
    const db = openDb(":memory:");
    const lib = createLibrary(db, [provider]);
    lib.upsertMedia(info);
    const received: PushItem[] = [];
    const manifest = {
      contract: 1,
      id: pluginId,
      name: pluginId,
      version: "1",
      description: "",
      kinds: ["movie", "show"],
      connect: { fields: [] },
      sync: { intervalSeconds: 60 },
      capabilities: { write: true },
    } satisfies Manifest;
    const host = {
      manifest: async () => manifest,
      call: async (_id: string, _path: string, body: { items: PushItem[] }) => {
        received.push(...body.items);
        return { results: body.items.map(() => ({ ok: true })) };
      },
    } as unknown as PluginHost;
    db.insert(connections)
      .values({
        id: "c1",
        pluginId,
        accountName: "me",
        credentials: encrypt(KEY, { token: "t" }),
        createdAt: Date.parse(day(1)),
        syncMode,
        syncModeSince: Date.parse(day(1)),
      })
      .run();
    const wb = createWriteback(db, lib, host, KEY);
    const add = (...list: NewEvent[]) => appendEvents(db, list, Date.now(), { followUnmarks: true });
    const sent = () => received.map((r) => [r.season, r.episode]);
    const conn = () => db.select().from(connections).get() as typeof connections.$inferSelect;
    return { db, lib, info, wb, add, sent, conn, received };
  }

  it("Stremio's S2E1 goes to Nuvio as S2E1, not TMDB's S1E25", async () => {
    const t = setup("nuvio");
    t.add(ev({ season: 2, episode: 1 }));
    await t.wb.push("c1");
    expect(t.sent()).toEqual([[2, 1]]);
  });

  it("a mark made in MediaTrove on TMDB's S1E25 goes to Nuvio as S2E1", async () => {
    const t = setup("nuvio");
    t.add(ev({ source: "nuvio", season: 2, episode: 2, occurredAt: day(1) })); // Nuvio's own S2: the map is on
    t.add(ev({ source: "manual", season: 1, episode: 25 }));
    await t.wb.push("c1");
    expect(t.sent()).toEqual([[2, 1]]);
  });

  it("nothing is sent when Nuvio already has that episode under its own number", async () => {
    const t = setup("nuvio");
    t.add(ev({ source: "nuvio", season: 2, episode: 1, occurredAt: day(2) }));
    t.add(ev({ source: "manual", season: 1, episode: 25, occurredAt: day(1) }));
    await t.wb.push("c1");
    expect(t.sent()).toEqual([]);
  });

  it("other apps number by TMDB: Stremio's S2E1 and a manual S1E25 are one episode, sent once as S1E25", async () => {
    const t = setup("player");
    t.add(ev({ season: 2, episode: 1 }), ev({ source: "manual", season: 1, episode: 25, occurredAt: day(3) }));
    await t.wb.push("c1");
    expect(t.sent()).toEqual([[1, 25]]);
  });

  it("Full: an unmark reaches each app under its own number", async () => {
    for (const [app, theirs] of [
      ["nuvio", [2, 1]],
      ["player", [1, 25]],
    ] as const) {
      const t = setup(app, jjkExtra, "full");
      t.add(ev({ source: "stremio", season: 2, episode: 1 })); // the evidence that turns the map on
      t.add(ev({ source: app, season: theirs[0], episode: theirs[1] }));
      t.add(ev({ source: "manual", kind: "unwatched", season: 1, episode: 25, occurredAt: day(3) }));
      await t.wb.push("c1");
      expect(t.received).toMatchObject([{ action: "unwatched", season: theirs[0], episode: theirs[1] }]);
    }
  });

  // --- marks on a show Stremio and Nuvio haven't reported anything unusual for yet (no map) ---

  it("the first manual mark on TMDB's S1E25 goes to Nuvio as S2E1, with nothing from Nuvio before it", async () => {
    const t = setup("nuvio");
    t.add(ev({ source: "manual", season: 1, episode: 25 }), ev({ source: "manual", season: 1, episode: 3 }));
    expect(await t.wb.push("c1")).toMatchObject({ ok: 2, failed: 0 });
    expect(t.sent().sort()).toEqual([
      [1, 3],
      [2, 1],
    ]);
    // Nuvio reporting it back is the same viewing: nothing new to send.
    t.add(ev({ source: "nuvio", season: 2, episode: 1, occurredAt: day(2, 21) }));
    await t.wb.push("c1");
    expect(t.received).toHaveLength(2);
  });

  // TMDB 7 + 3, Cinemeta 3 + 3 + 3: TMDB's S2E1 could be S2E1 or S3E2 in the app.
  const oddSplit = {
    imdb: "tt1",
    seasons: [
      { number: 1, episodeCount: 7 },
      { number: 2, episodeCount: 3 },
    ],
    cinemetaSeasons: [
      { number: 1, episodeCount: 3 },
      { number: 2, episodeCount: 3 },
      { number: 3, episodeCount: 3 },
    ],
  };

  it("a mark whose number in Nuvio can't be known waits, with the reason shown; the rest still go", async () => {
    const t = setup("nuvio", oddSplit);
    t.add(ev({ source: "manual", season: 2, episode: 1 }), ev({ source: "manual", season: 1, episode: 2 }));
    const s = await t.wb.push("c1");
    expect(t.sent()).toEqual([[1, 2]]);
    expect(s).toMatchObject({ ok: 1, failed: 1 });
    expect(s?.error).toContain("JUJUTSU KAISEN");
    expect(t.conn().lastPushAt).toBeNull(); // looked at again next time
    expect(await t.wb.preview("c1", "add")).toMatchObject({ watched: 0, titles: 0 });
  });

  it("an episode Nuvio itself reported under that number isn't in doubt: its unmark goes through", async () => {
    const t = setup("nuvio", oddSplit, "full");
    t.add(ev({ source: "nuvio", season: 2, episode: 1 }));
    t.add(ev({ source: "manual", kind: "unwatched", season: 2, episode: 1, occurredAt: day(3) }));
    expect(await t.wb.push("c1")).toMatchObject({ ok: 1, failed: 0 });
    expect(t.received).toMatchObject([{ action: "unwatched", season: 2, episode: 1 }]);
  });

  it("marks from Stremio are already in Nuvio's numbering and never wait", async () => {
    const t = setup("nuvio", oddSplit);
    t.add(ev({ season: 2, episode: 1 }));
    expect(await t.wb.push("c1")).toMatchObject({ ok: 1, failed: 0 });
    expect(t.sent()).toEqual([[2, 1]]);
  });

  it("waits while Cinemeta's sizes are missing, then sends the right number once they're there", async () => {
    const t = setup("nuvio", { ...jjkExtra, cinemetaSeasons: undefined });
    t.add(ev({ source: "manual", season: 1, episode: 25 }));
    expect(await t.wb.push("c1")).toMatchObject({ ok: 0, failed: 1 });
    expect(t.sent()).toEqual([]);
    t.lib.upsertMedia({ ...t.info, extra: jjkExtra });
    expect(await t.wb.push("c1")).toMatchObject({ ok: 1, failed: 0 });
    expect(t.sent()).toEqual([[2, 1]]);
  });

  it("a show Cinemeta doesn't know, or is a season behind on, still goes out under TMDB's numbers", async () => {
    const behind = {
      imdb: "tt1",
      seasons: [
        { number: 1, episodeCount: 10 },
        { number: 2, episodeCount: 8 },
      ],
      cinemetaSeasons: [{ number: 1, episodeCount: 10 }],
    };
    for (const extra of [{ ...jjkExtra, cinemetaSeasons: null }, behind]) {
      const t = setup("nuvio", extra);
      t.add(ev({ source: "manual", season: 2, episode: 1 }));
      expect(await t.wb.push("c1")).toMatchObject({ ok: 1, failed: 0 });
      expect(t.sent()).toEqual([[2, 1]]);
    }
  });

  it('"only new marks from now on" also covers marks that were waiting', async () => {
    const t = setup("nuvio", oddSplit);
    t.add(ev({ source: "manual", season: 2, episode: 1 }));
    t.wb.setMode("c1", "off");
    await t.wb.settleBacklog("c1", "add");
    t.wb.setMode("c1", "add");
    expect(await t.wb.push("c1")).toMatchObject({ sent: 0, failed: 0 });
    expect(t.sent()).toEqual([]);
  });
});

describe("library keeps Cinemeta's sizes when a lookup fails", () => {
  it("a refresh with cinemetaSeasons undefined keeps the stored ones", () => {
    const db = openDb(":memory:");
    const lib = createLibrary(db, []);
    const base: MediaInfo = {
      key: jjk,
      kind: "show",
      title: "JJK",
      year: 2020,
      poster: null,
      overview: null,
      genres: [],
      extra: jjkExtra,
    };
    lib.upsertMedia(base);
    const row = lib.upsertMedia({ ...base, extra: { ...jjkExtra, cinemetaSeasons: undefined } });
    expect(row.extra.cinemetaSeasons).toEqual(jjkExtra.cinemetaSeasons);
  });
});
