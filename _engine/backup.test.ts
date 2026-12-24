import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BackupError, exportAll, restore, weeklyBackup } from "./backup.ts";
import { emailBackup, mailer } from "./backup-email.ts";
import { connections, events, media, openDb, watchlist } from "./db.ts";
import { appendEvents, eventsFor, project } from "./events.ts";
import { createLibrary } from "./library.ts";
import type { MediaInfo, MetadataProvider } from "./metadata/types.ts";
import { getSettings, updateSettings } from "./settings.ts";

const movie: MediaInfo = {
  key: "tmdb-movie-603",
  kind: "movie",
  title: "The Matrix",
  year: 1999,
  poster: null,
  overview: null,
  genres: [],
  extra: {},
};
const none: MetadataProvider = { kinds: ["movie", "show"], search: async () => [], details: async () => movie };

function library() {
  const db = openDb(":memory:");
  createLibrary(db, [none]).upsertMedia(movie);
  appendEvents(db, [
    { mediaKey: movie.key, kind: "watched", source: "manual", occurredAt: "2024-01-01T20:00:00.000Z" },
    { mediaKey: movie.key, kind: "watched", source: "stremio", occurredAt: "2025-06-01T20:00:00.000Z" },
  ]);
  db.insert(connections)
    .values({ id: "c", pluginId: "stremio", accountName: "me", credentials: "secret", createdAt: 1 })
    .run();
  return db;
}

describe("emailed backups (Resend)", () => {
  const env = {
    RESEND_API_KEY: "re_test",
    MEDIATROVE_BACKUP_EMAIL_TO: "me@example.com",
    MEDIATROVE_BACKUP_EMAIL_FROM: "MediaTrove <backups@example.com>",
  };

  it("does nothing unless all three settings are there", async () => {
    expect(mailer({ RESEND_API_KEY: "re_test" })).toBeNull();
    const meta = { titles: 0, events: 0 };
    expect(await emailBackup(mailer({}), "me@example.com", "mediatrove-2026-10-06.json", "{}", meta)).toBe(false);
    expect(await emailBackup(mailer(env), undefined, "mediatrove-2026-10-06.json", "{}", meta)).toBe(false);
  });

  it("sends the file as an attachment, to the configured address", async () => {
    let sent: { headers: Record<string, string>; body: Record<string, unknown> } | null = null;
    const fake = (async (_url: string, init: RequestInit) => {
      sent = { headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) };
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const file = "mediatrove-2026-10-06.json";
    expect(
      await emailBackup(mailer(env, fake), env.MEDIATROVE_BACKUP_EMAIL_TO, file, '{"a":1}', { titles: 3, events: 9 }),
    ).toBe(true);
    expect(sent).toMatchObject({
      headers: { Authorization: "Bearer re_test" },
      body: {
        to: ["me@example.com"],
        subject: "Your MediaTrove backup (2026-10-06)",
        attachments: [{ filename: "mediatrove-2026-10-06.json", content: Buffer.from('{"a":1}').toString("base64") }],
      },
    });
  });
});

describe("backups", () => {
  it("hold every title and event, never connections or credentials", () => {
    const b = exportAll(library());
    expect(b.media).toHaveLength(1);
    expect(b.events).toHaveLength(2);
    expect(JSON.stringify(b)).not.toContain("secret");
  });

  it("restore into an empty library brings everything back; restoring again adds nothing", () => {
    const backup = JSON.parse(JSON.stringify(exportAll(library())));
    const fresh = openDb(":memory:");
    expect(restore(fresh, backup)).toMatchObject({ titles: 1, events: 2, added: 2 });
    expect(project("movie", eventsFor(fresh, movie.key)).watchCount).toBe(2);
    expect(restore(fresh, backup).added).toBe(0);
  });

  it("refuses files that aren't backups", () => {
    expect(() => restore(openDb(":memory:"), { hello: 1 })).toThrow(/isn't a MediaTrove backup/);
  });

  it("weekly: writes when the newest is a week old, keeps the last 8", () => {
    const db = library();
    const dir = mkdtempSync(join(tmpdir(), "mt-backup-"));
    const day = 24 * 60 * 60 * 1000;
    const start = Date.parse("2026-01-01T12:00:00Z");
    expect(weeklyBackup(db, dir, start)).toBe("mediatrove-2026-01-01.json");
    for (let w = 1; w <= 10; w++) {
      // The file's own mtime is "now" in this test, so pretend a week passed by using a later date each time.
      const written = weeklyBackup(db, dir, Date.now() + w * 8 * day);
      expect(written).not.toBeNull();
    }
    expect(readdirSync(join(dir, "backups"))).toHaveLength(8);
  });
});

describe("backups keep the watchlist (2026-10-07)", () => {
  it("exports it and restores it; older backups without one still restore", () => {
    const db = openDb(":memory:");
    db.insert(watchlist).values({ mediaKey: "tmdb-movie-603", addedAt: 1 }).run();
    const backup = JSON.parse(JSON.stringify(exportAll(db)));
    expect(backup.watchlist).toEqual([{ mediaKey: "tmdb-movie-603", addedAt: 1 }]);
    const fresh = openDb(":memory:");
    restore(fresh, backup);
    expect(fresh.select().from(watchlist).all()).toHaveLength(1);
    const { watchlist: _, ...old } = backup;
    expect(() => restore(openDb(":memory:"), old)).not.toThrow();
  });
});

describe("backups bring settings back", () => {
  /** A movie at 85%, in a library that counts 80% as watched. */
  function at80() {
    const db = openDb(":memory:");
    createLibrary(db, [none]).upsertMedia(movie);
    appendEvents(db, [
      { mediaKey: movie.key, kind: "progress", progress: 0.85, source: "manual", occurredAt: "2024-01-01T20:00:00Z" },
    ]);
    updateSettings(db, { watchedThreshold: 0.8, theme: "forest", setupComplete: true });
    return db;
  }
  const status = (db: ReturnType<typeof openDb>) =>
    project("movie", eventsFor(db, movie.key), undefined, getSettings(db).watchedThreshold).status;

  it("a fresh install, first-run setup done, gets the backup's settings and shows the same status", () => {
    const from = at80();
    const fresh = openDb(":memory:");
    updateSettings(fresh, { watchedThreshold: 0.9, setupComplete: true }); // what the welcome page saves
    restore(fresh, JSON.parse(JSON.stringify(exportAll(from))));
    expect(status(from)).toBe("completed");
    expect(status(fresh)).toBe("completed");
    expect(getSettings(fresh)).toMatchObject({ watchedThreshold: 0.8, theme: "forest" });
  });

  it("a library with history keeps the settings chosen there and only gains the missing ones", () => {
    const used = library();
    updateSettings(used, { watchedThreshold: 0.95 });
    restore(used, JSON.parse(JSON.stringify(exportAll(at80()))));
    expect(getSettings(used)).toMatchObject({ watchedThreshold: 0.95, theme: "forest" });
  });

  it("settings this version doesn't know or accept are left out", () => {
    const b = JSON.parse(JSON.stringify(exportAll(at80())));
    b.settings.push({ key: "watchlistUntil", value: "lots" }, { key: "somethingElse", value: 1 });
    const fresh = openDb(":memory:");
    restore(fresh, b);
    expect(getSettings(fresh)).toMatchObject({ theme: "forest", watchlistUntil: 0.25 });
    expect(getSettings(fresh)).not.toHaveProperty("somethingElse");
  });
});

describe("a damaged backup changes nothing", () => {
  const backup = () => JSON.parse(JSON.stringify(exportAll(library())));
  const bad: Record<string, (b: ReturnType<typeof backup>) => void> = {
    "an event without a time": (b) => b.events.push({ ...b.events[0], occurredAt: undefined }),
    "an event with a time that isn't one": (b) => b.events.push({ ...b.events[0], occurredAt: "yesterday" }),
    "an event of an unknown kind": (b) => b.events.push({ ...b.events[0], kind: "eaten" }),
    "a title without a name": (b) => b.media.push({ ...b.media[0], key: "tmdb-movie-1", title: undefined }),
    "a watchlist that isn't a list": (b) => {
      b.watchlist = { a: 1 };
    },
  };
  for (const [name, damage] of Object.entries(bad)) {
    it(name, () => {
      const b = backup();
      damage(b);
      const fresh = openDb(":memory:");
      expect(() => restore(fresh, b)).toThrow(BackupError);
      expect(fresh.select().from(events).all()).toEqual([]);
      expect(fresh.select().from(media).all()).toEqual([]);
    });
  }
});
