import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { onWatchlist } from "../app/src/lib/api.ts";
import { createApp } from "./app.ts";
import { events, openDb, pushes } from "./db.ts";
import { appendEvents, eventId, type NewEvent } from "./events.ts";
import type { MediaInfo, MetadataProvider } from "./metadata/types.ts";

const fakeInfo: Record<string, MediaInfo> = {
  "tmdb-movie-603": {
    key: "tmdb-movie-603",
    kind: "movie",
    title: "The Matrix",
    year: 1999,
    poster: null,
    overview: null,
    genres: ["Action"],
    extra: {},
  },
  "tmdb-show-95396": {
    key: "tmdb-show-95396",
    kind: "show",
    title: "Severance",
    year: 2022,
    poster: null,
    overview: null,
    genres: ["Drama"],
    extra: { totalEpisodes: 19, airedEpisodes: 3 },
  },
  "audible-audiobook-B08G9PRS1K": {
    key: "audible-audiobook-B08G9PRS1K",
    kind: "audiobook",
    title: "Project Hail Mary",
    year: 2021,
    poster: null,
    overview: null,
    genres: ["Science Fiction & Fantasy"],
    extra: { runtimeMin: 970 },
  },
};

const fake: MetadataProvider = {
  kinds: ["movie", "show", "audiobook"],
  search: async (kind) => Object.values(fakeInfo).filter((m) => m.kind === kind),
  details: async (key) => fakeInfo[key],
};

function setup(file = ":memory:") {
  const db = openDb(file);
  return { db, app: createApp(db, [fake]) };
}

const post = (app: ReturnType<typeof setup>["app"], body: unknown) =>
  app.request("/api/events", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });

describe("event log", () => {
  const e: NewEvent = {
    mediaKey: "tmdb-movie-603",
    kind: "watched",
    source: "manual",
    occurredAt: "2026-10-05T20:00:00.000Z",
  };

  it("stores the same event only once", () => {
    const { db } = setup();
    expect(appendEvents(db, [e]).inserted).toBe(1);
    expect(appendEvents(db, [e]).inserted).toBe(0);
    expect(appendEvents(db, [{ ...e }, { ...e }]).inserted).toBe(0);
  });

  it("gives different events different ids", () => {
    expect(eventId(e)).not.toBe(eventId({ ...e, occurredAt: "2026-10-05T21:00:00.000Z" }));
    expect(eventId(e)).not.toBe(eventId({ ...e, source: "stremio" }));
  });
});

describe("api", () => {
  it("tracks a movie, three episodes, and audiobook progress", async () => {
    const { app } = setup();
    expect((await post(app, { mediaKey: "tmdb-movie-603", kind: "watched" })).status).toBe(201);
    await post(
      app,
      [1, 2, 3].map((n) => ({ mediaKey: "tmdb-show-95396", kind: "watched", season: 1, episode: n })),
    );
    await post(app, { mediaKey: "audible-audiobook-B08G9PRS1K", kind: "progress", progress: 0.4 });

    const lib = (await (await app.request("/api/library")).json()) as {
      media: { key: string };
      state: Record<string, unknown>;
    }[];
    const by = Object.fromEntries(lib.map((i) => [i.media.key, i.state]));
    expect(by["tmdb-movie-603"]).toMatchObject({ status: "completed", watchCount: 1 });
    expect(by["tmdb-show-95396"]).toMatchObject({ status: "completed" }); // 3 of 3 aired; more announced but undated
    expect(by["tmdb-show-95396"].watchedEpisodes).toHaveLength(3);
    expect(by["audible-audiobook-B08G9PRS1K"]).toMatchObject({ status: "listening", progress: 0.4 });

    const history = (await (await app.request("/api/history")).json()) as unknown[];
    expect(history).toHaveLength(5);
  });

  it("unwatching an episode and finishing a book update the state", async () => {
    const { app } = setup();
    await post(app, [
      { mediaKey: "tmdb-show-95396", kind: "watched", season: 1, episode: 1, occurredAt: "2026-10-01T00:00:00Z" },
      { mediaKey: "tmdb-show-95396", kind: "unwatched", season: 1, episode: 1, occurredAt: "2026-10-02T00:00:00Z" },
      { mediaKey: "audible-audiobook-B08G9PRS1K", kind: "finished", occurredAt: "2026-10-03T00:00:00Z" },
    ]);
    const lib = (await (await app.request("/api/library")).json()) as {
      media: { key: string };
      state: Record<string, unknown>;
    }[];
    const by = Object.fromEntries(lib.map((i) => [i.media.key, i.state]));
    expect(by["tmdb-show-95396"]).toBeUndefined(); // nothing left watched: not listed (no watchlist yet)
    expect(by["audible-audiobook-B08G9PRS1K"]).toMatchObject({ status: "finished", progress: 1 });
  });

  it("filters the library by kind and rejects bad input", async () => {
    const { app } = setup();
    await post(app, { mediaKey: "tmdb-movie-603", kind: "watched" });
    await post(app, { mediaKey: "audible-audiobook-B08G9PRS1K", kind: "progress", progress: 0.1 });
    const movies = (await (await app.request("/api/library?kind=movie")).json()) as unknown[];
    expect(movies).toHaveLength(1);
    expect((await post(app, { mediaKey: "tmdb-movie-603", kind: "progress", progress: 2 })).status).toBe(400);
    expect((await app.request("/api/search?kind=book&q=x")).status).toBe(400);
  });

  it("keeps history in the database file across restarts", async () => {
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const file = join(tmpdir(), `mediatrove-test-${Date.now()}.db`);
    const first = setup(file);
    await post(first.app, { mediaKey: "tmdb-movie-603", kind: "watched" });
    const second = setup(file);
    const lib = (await (await second.app.request("/api/library")).json()) as unknown[];
    expect(lib).toHaveLength(1);
  });
});

describe("watchlist (2026-10-07)", () => {
  type Lib = { media: { key: string }; state: { status: string }; watchlistedAt: number | null }[];
  const library = async (app: ReturnType<typeof setup>["app"]) =>
    (await (await app.request("/api/library")).json()) as Lib;

  it("a saved title shows as planned until it's started, then moves on by itself", async () => {
    const { app } = setup();
    expect((await app.request("/api/watchlist/tmdb-movie-603", { method: "PUT" })).status).toBe(200);
    let lib = await library(app);
    expect(lib).toHaveLength(1);
    expect(lib[0]).toMatchObject({ state: { status: "planned" } });
    expect(lib[0].watchlistedAt).toBeTypeOf("number");
    expect(
      ((await (await app.request("/api/media/tmdb-movie-603")).json()) as { watchlisted: boolean }).watchlisted,
    ).toBe(true);

    await post(app, { mediaKey: "tmdb-movie-603", kind: "watched" });
    lib = await library(app);
    expect(lib[0].state.status).toBe("completed");
  });

  it("a title the metadata source doesn't know is not found, not a server error", async () => {
    const { app } = setup();
    expect((await app.request("/api/watchlist/audible-audiobook-B0NOTREAL1", { method: "PUT" })).status).toBe(404);
  });

  it("removing it takes it off; a title never saved and never watched isn't listed", async () => {
    const { app } = setup();
    await app.request("/api/watchlist/tmdb-show-95396", { method: "PUT" });
    await app.request("/api/watchlist/tmdb-show-95396", { method: "DELETE" });
    expect(await library(app)).toHaveLength(0);
  });

  it("keeps a started title on the Watchlist page until the set percentage (2026-10-09)", async () => {
    const { app } = setup();
    expect(((await (await app.request("/api/settings")).json()) as { watchlistUntil: number }).watchlistUntil).toBe(
      0.25,
    );
    const saved = await app.request("/api/settings", {
      method: "PUT",
      body: JSON.stringify({ watchlistUntil: 0.4 }),
      headers: { "content-type": "application/json" },
    });
    expect(((await saved.json()) as { watchlistUntil: number }).watchlistUntil).toBe(0.4);
    await app.request("/api/watchlist/tmdb-movie-603", { method: "PUT" });
    const shown = async (until: number) => (await library(app)).filter((i) => onWatchlist(i as never, until)).length;
    expect(await shown(0.25)).toBe(1); // saved, never started
    await post(app, { mediaKey: "tmdb-movie-603", kind: "progress", progress: 0.1 });
    expect(await shown(0.25)).toBe(1); // 10%: still on it
    expect(await shown(0)).toBe(0); // 0 = leave as soon as it's started
    await post(app, { mediaKey: "tmdb-movie-603", kind: "progress", progress: 0.3 });
    expect(await shown(0.25)).toBe(0); // 30%: past it
    expect(await shown(0.5)).toBe(1);
    await post(app, { mediaKey: "tmdb-movie-603", kind: "watched" });
    expect(await shown(0.9)).toBe(0); // finished always leaves
  });
});

describe("favorites (2026-10-09)", () => {
  type Lib = { media: { key: string }; state: { status: string }; favoritedAt: number | null }[];
  const library = async (app: ReturnType<typeof setup>["app"]) =>
    (await (await app.request("/api/library")).json()) as Lib;
  const favorited = async (app: ReturnType<typeof setup>["app"]) =>
    ((await (await app.request("/api/media/tmdb-movie-603")).json()) as { favorited: boolean }).favorited;

  it("stars a title, lists it even with no activity, unstars it, and survives a backup", async () => {
    const { app } = setup();
    expect(await favorited(app)).toBe(false);
    expect((await app.request("/api/favorites/tmdb-movie-603", { method: "PUT" })).status).toBe(200);
    expect(await favorited(app)).toBe(true);
    let lib = await library(app);
    expect(lib).toHaveLength(1);
    expect(lib[0]).toMatchObject({ media: { key: "tmdb-movie-603" }, state: { status: "planned" } });
    expect(lib[0].favoritedAt).toBeTypeOf("number");

    const backup = await (await app.request("/api/backup")).json();
    await app.request("/api/favorites/tmdb-movie-603", { method: "DELETE" });
    expect(await favorited(app)).toBe(false);
    expect(await library(app)).toHaveLength(0);

    const form = new FormData();
    form.set("file", new File([JSON.stringify(backup)], "backup.json"));
    const restored = await app.request("/api/backup/restore", { method: "POST", body: form });
    expect(restored.status).toBe(200);
    lib = await library(app);
    expect(lib[0].favoritedAt).toBeTypeOf("number");
    expect((await app.request("/api/favorites/audible-audiobook-B0NOTREAL1", { method: "PUT" })).status).toBe(404);
  });
});

describe("times with a timezone offset", () => {
  const movie = "tmdb-movie-603";
  const utc = "2026-10-02T00:00:00.000Z";

  it("are put in order by when they happened: watched at 00:00Z, unmarked at 01:00Z is unmarked", async () => {
    const { app, db } = setup();
    await post(app, [
      { mediaKey: movie, kind: "watched", occurredAt: "2026-10-02T02:00:00+02:00" },
      { mediaKey: movie, kind: "unwatched", occurredAt: "2026-10-02T01:00:00.000Z" },
    ]);
    const detail = (await (await app.request("/api/media/tmdb-movie-603")).json()) as { state: { status: string } };
    expect(detail.state.status).toBe("planned");
    expect(db.select().from(events).all()).toHaveLength(2);
  });

  it("the same moment written two ways is one event", async () => {
    const { app, db } = setup();
    await post(app, { mediaKey: movie, kind: "watched", occurredAt: "2026-10-02T02:00:00+02:00" });
    await post(app, { mediaKey: movie, kind: "watched", occurredAt: "2026-10-02T00:00:00Z" });
    expect(db.select().from(events).all()).toHaveLength(1);
  });

  it("events stored before this are put right when the database opens, without doubles", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "mt-times-")), "t.db");
    const old = openDb(file);
    const raw = (occurredAt: string, id: string, kind = "watched") => ({
      id,
      mediaKey: movie,
      kind,
      source: "manual",
      occurredAt,
      createdAt: 5,
    });
    old
      .insert(events)
      .values([
        raw(utc, eventId({ mediaKey: movie, kind: "watched", source: "manual", occurredAt: utc })),
        raw("2026-10-02T02:00:00+02:00", "same-moment"),
        raw("2026-10-02T03:00:00+02:00", "unmark", "unwatched"),
        raw("not a date", "broken"),
      ])
      .run();
    old
      .insert(pushes)
      .values({
        connectionId: "c",
        mediaKey: movie,
        season: -1,
        episode: -1,
        action: "watched",
        at: "2026-10-02T02:00:00+02:00",
        status: "ok",
        pushedAt: 1,
      })
      .run();
    old.$client.close();
    const read = () => {
      const db = openDb(file);
      const rows = db.select().from(events).all();
      const sent = db.select().from(pushes).all();
      db.$client.close();
      return { rows, sent };
    };
    const { rows, sent } = read();
    expect(rows.map((r) => [r.kind, r.occurredAt, r.createdAt]).sort()).toEqual([
      ["unwatched", "2026-10-02T01:00:00.000Z", 5],
      ["watched", utc, 5],
      ["watched", "not a date", 5],
    ]);
    expect(sent[0].at).toBe(utc);
    expect(read().rows).toEqual(rows); // opening it again changes nothing
  });
});
