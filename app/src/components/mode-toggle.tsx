import { cn } from "cn";
import { Moon, Sun } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { applyLook, type Look, loadLook, lookForSide, onLookChange, previewing, type Side, sideOf } from "@/lib/theme";

const sides: { id: Side; label: string; Icon: typeof Sun }[] = [
  { id: "light", label: "Light", Icon: Sun },
  { id: "dark", label: "Dark", Icon: Moon },
];

export function ModeToggle({ className, onChange }: { className?: string; onChange?: (look: Look) => void }) {
  // Read after mount: the server render can't know the visitor's choice (the boot script already painted it).
  const [look, setLook] = useState<Look | null>(null);
  useEffect(() => {
    setLook(loadLook());
    const off = onLookChange(setLook, true); // the Appearance picker may change the theme under us
    return () => {
      off();
    };
  }, []);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  // A tap on a side no theme here can show says why for a moment (a title tooltip never shows on a phone).
  const [note, setNote] = useState<Side | null>(null);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 2500);
    return () => clearTimeout(t);
  }, [note]);

  const shown: Side | null = look ? sideOf(look) : null;
  const usable = (s: Side) => !look || lookForSide(look, s) !== null;
  const why = (s: Side) => `No ${s} theme in this app`;

  const pick = (s: Side) => {
    if (!look || s === shown) return;
    const next = lookForSide(loadLook(), s);
    if (!next) return setNote(s);
    const applied = applyLook(next, { picked: true });
    setLook(applied);
    if (!previewing) onChange?.(applied); // a ?duwop= try-it link is never saved
  };

  // Radio group keys: arrows move to the other side and pick it; Tab leaves the group.
  const onKey = (e: KeyboardEvent, i: number) => {
    const step =
      e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step || !look) return;
    e.preventDefault();
    const next = (i + step + sides.length) % sides.length;
    if (!usable(sides[next].id)) return setNote(sides[next].id);
    pick(sides[next].id);
    refs.current[next]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label="Colour mode"
      className={cn("relative inline-flex items-center rounded-full border border-border", className)}
    >
      {sides.map(({ id, label, Icon }, i) => {
        const on = shown === id;
        const off = !usable(id);
        return (
          // biome-ignore lint/a11y/useSemanticElements: icon buttons in a radiogroup (the WAI-ARIA radio pattern)
          <button
            key={id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={off ? `${label} (${why(id)})` : label}
            title={off ? why(id) : label}
            aria-disabled={off || undefined}
            // One stop in the Tab order: the side showing (or the first, before the look is read).
            tabIndex={on || (!shown && i === 0) ? 0 : -1}
            onClick={() => pick(id)}
            onKeyDown={(e) => onKey(e, i)}
            // 44px hit area; the visible dot inside is smaller so the switch stays compact in a header.
            className="group grid size-11 place-items-center rounded-full outline-none aria-disabled:cursor-not-allowed"
          >
            <span
              className={cn(
                "grid size-8 place-items-center rounded-full text-muted-foreground transition-colors",
                "group-hover:text-foreground group-focus-visible:ring-2 group-focus-visible:ring-ring",
                // A gap between dot and ring, so the ring shows on the chosen (filled) dot too.
                "group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-background",
                "group-aria-disabled:opacity-40 group-aria-disabled:group-hover:text-muted-foreground",
                on && "bg-primary text-primary-foreground group-hover:text-primary-foreground",
              )}
            >
              <Icon className="size-4" aria-hidden />
            </span>
          </button>
        );
      })}
      <span
        role="status"
        className={cn(
          "pointer-events-none absolute top-full right-0 mt-1 rounded-md border bg-popover px-2 py-1 text-xs whitespace-nowrap text-popover-foreground shadow-sm",
          !note && "sr-only",
        )}
      >
        {note ? why(note) : ""}
      </span>
    </div>
  );
}
