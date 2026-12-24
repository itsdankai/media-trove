// Backups of the library: every title and every event (what was watched, when, from where), plus
// the watchlist and settings, as one JSON file. Connections are left out on purpose: their credentials are encrypted with
// this install's key and would be useless (and sensitive) anywhere else; reconnect apps after a restore.
//
// Restoring adds the backup's events through appendEvents, whose ids are content hashes, so restoring
// the same backup twice, or into a library that already has some of it, adds nothing twice.
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { type Db, events, favorites, media, settings, watchlist } from "./db.ts";
import { isoUtc } from "./event-id.ts";
import { appendEvents, type NewEvent } from "./events.ts";
import { mediaKinds } from "./metadata/types.ts";
import { settingsSchema } from "./settings.ts";

export const BACKUP_FORMAT = "mediatrove-backup";
const KEEP = 8; // weekly backups kept: about two months
const WEEK = 7 * 24 * 60 * 60 * 1000;

export function exportAll(db: Db) {
  return {
    format: BACKUP_FORMAT,
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: db.select().from(settings).all(),
    media: db.select().from(media).all(),
    watchlist: db.select().from(watchlist).all(),
    favorites: db.select().from(favorites).all(),
    events: db
      .select()
      .from(events)
      .all()
      .map(({ createdAt: _, ...e }) => e),
  };
}

export type Backup = ReturnType<typeof exportAll>;

export class BackupError extends Error {}

const eventRow = z.object({
  mediaKey: z.string().min(1),
  kind: z.enum(["watched", "unwatched", "progress", "finished"]),
  season: z.number().int().nullish(),
  episode: z.number().int().nullish(),
  progress: z.number().nullish(),
  source: z.string().min(1),
  occurredAt: z.string().refine((t) => isoUtc(t) !== null, "not a time"),
});
const mediaRow = z.looseObject({
  key: z.string().min(1),
  kind: z.enum(mediaKinds),
  title: z.string(),
  genres: z.array(z.string()),
  extra: z.record(z.string(), z.unknown()),
});

/** Adds a backup's titles, events and settings: all of it, or nothing. Returns how many events were new. */
export function restore(db: Db, data: unknown) {
  const b = data as Partial<Backup>;
  if (b?.format !== BACKUP_FORMAT || !Array.isArray(b.events) || !Array.isArray(b.media))
    throw new BackupError("That file isn't a MediaTrove backup.");
  try {
    return db.$client.transaction(() => restoreAll(db, b as Backup))();
  } catch (e) {
    const issue = e instanceof z.ZodError ? e.issues[0] : null;
    const why = issue ? `${issue.path.join(".")}: ${issue.message}` : (e as Error).message;
    throw new BackupError(`Nothing was restored, because the backup couldn't be added in full (${why}).`);
  }
}

function restoreAll(db: Db, b: Backup) {
  const fresh = !db.select({ id: events.id }).from(events).limit(1).get();
  const list: NewEvent[] = z.array(eventRow).parse(b.events);
  z.array(mediaRow).parse(b.media);
  for (const m of b.media) db.insert(media).values(m).onConflictDoNothing().run();
  // Backups from before the watchlist (2026-10-07) don't have one.
  for (const w of b.watchlist ?? []) db.insert(watchlist).values(w).onConflictDoNothing().run();
  for (const f of b.favorites ?? []) db.insert(favorites).values(f).onConflictDoNothing().run(); // since 2026-10-09
  restoreSettings(db, b.settings ?? [], fresh);
  // Unmarks from apps are stored as-is here: they were already accepted when first synced.
  const { inserted } = appendEvents(db, list, Date.now(), { followUnmarks: true });
  return { titles: b.media.length, events: list.length, added: inserted };
}

/**
 * A library with no history yet takes the backup's settings (first-run setup has already saved a watched
 * threshold, so "only what's missing" would lose the backup's). One in use keeps its own and gains the rest.
 */
function restoreSettings(db: Db, rows: Backup["settings"], fresh: boolean) {
  const shape: Record<string, z.ZodType> = settingsSchema.omit({ setupComplete: true }).shape;
  for (const { key, value } of rows) {
    if (!Object.hasOwn(shape, key) || value == null || !shape[key].safeParse(value).success) continue;
    const insert = db.insert(settings).values({ key, value });
    if (fresh) insert.onConflictDoUpdate({ target: settings.key, set: { value } }).run();
    else insert.onConflictDoNothing().run();
  }
}

/** Writes a weekly backup into <data>/backups when the newest one is a week old; keeps the last few. */
export function weeklyBackup(db: Db, dataDir: string, now = Date.now()) {
  const dir = join(dataDir, "backups");
  mkdirSync(dir, { recursive: true });
  const files = readdirSync(dir)
    .filter((f) => /^mediatrove-\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort();
  const newest = files.at(-1);
  if (newest && now - statSync(join(dir, newest)).mtimeMs < WEEK) return null;
  const file = `mediatrove-${new Date(now).toISOString().slice(0, 10)}.json`;
  writeFileSync(join(dir, file), JSON.stringify(exportAll(db)));
  for (const old of [...files, file].sort().slice(0, -KEEP)) rmSync(join(dir, old)); // rotate: only our own files
  return file;
}

export function latestBackup(dataDir: string) {
  try {
    const dir = join(dataDir, "backups");
    const newest = readdirSync(dir)
      .filter((f) => /^mediatrove-\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort()
      .at(-1);
    return newest ? { file: newest, at: statSync(join(dir, newest)).mtimeMs } : null;
  } catch {
    return null;
  }
}
