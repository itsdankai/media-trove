// An event's id and time format. Apart from events.ts because db.ts needs them to upgrade old rows.
import { createHash } from "node:crypto";
import type { NewEvent } from "./events.ts";

/** Same content, same id. A plugin re-sending an event it already sent changes nothing. */
export function eventId(e: NewEvent) {
  const parts = [e.source, e.mediaKey, e.kind, e.season ?? "", e.episode ?? "", e.progress ?? "", e.occurredAt];
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32);
}

/** A time as UTC with milliseconds, the one form stored: times are compared as text. Null when it isn't a time. */
export function isoUtc(time: string) {
  const t = Date.parse(time);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}
