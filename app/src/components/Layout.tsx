// The frame around every signed-in page: DUWOP's app shell (@duwop/app-shell), sidebar variant (11 pages don't fit a
// top bar at 1280). Search is a header tool (in More on phones); Settings, Admin (admins only) and Log out are in the
// account menu; the Anymouse and the Sun / Moon switch sit at the right end. TMDB's notice closes every page.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bookmark,
  CalendarDays,
  Clapperboard,
  FileUp,
  Headphones,
  History,
  House,
  Plug,
  Search as SearchIcon,
  Sparkles,
  Star,
  Tv,
} from "lucide-react";
import { type FormEvent, type ForwardRefExoticComponent, type RefAttributes, useEffect, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router";
import { AppShell, activeFor, type ShellLinkProps } from "@/components/app-shell";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { authClient, must } from "@/lib/auth";
import { applyLook, type Look } from "@/lib/theme";
import { PopcornRain } from "./popcorn";

const nav = [
  { href: "/", label: "Home", icon: House },
  { href: "/movies", label: "Movies", icon: Clapperboard },
  { href: "/shows", label: "Shows", icon: Tv },
  { href: "/anime", label: "Anime", icon: Sparkles },
  { href: "/audiobooks", label: "Audiobooks", icon: Headphones },
  { href: "/watchlist", label: "Watchlist", icon: Bookmark },
  { href: "/favorites", label: "Favorites", icon: Star },
  { href: "/calendar", label: "Calendar", icon: CalendarDays },
  { href: "/history", label: "History", icon: History },
  { href: "/plugins", label: "Plugins", icon: Plug },
  { href: "/import", label: "Import", icon: FileUp },
];

const RouterLink = ({ href, ...p }: ShellLinkProps) => <Link to={href} {...p} />;

export function Layout() {
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const location = useLocation();
  // On the results page the box keeps what was searched, so it can be refined (Astra critique 2026-10-09).
  useEffect(() => {
    if (location.pathname === "/search") setQ(new URLSearchParams(location.search).get("q") ?? "");
  }, [location.pathname, location.search]);
  const { data: settings } = useQuery({ queryKey: ["settings"], queryFn: api.settings });
  const { data: session } = authClient.useSession();
  const user = session?.user as { name: string; email: string; role?: string | null } | undefined;
  const qc = useQueryClient();
  // The Sun / Moon switch can change the theme too (Ember is dark only, so Sun goes to Daylight): save the whole look.
  const saveLook = useMutation({
    mutationFn: ({ theme, effects, amoled, font, palette, mode, lightTheme, darkTheme }: Look) =>
      api.saveSettings({ theme, effects, amoled, font, palette, mode, lightTheme, darkTheme }),
    onSuccess: (s) => qc.setQueryData(["settings"], s),
  });
  // The saved look (Settings → Appearance), kept in step with the server's copy.
  useEffect(() => {
    if (settings) applyLook(settings);
  }, [settings]);

  // First run: send people to setup until they've saved it once.
  useEffect(() => {
    if (settings && !settings.setupComplete) navigate("/setup", { replace: true });
  }, [settings, navigate]);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (q.trim()) navigate(`/search?q=${encodeURIComponent(q.trim())}`);
  }
  const signOut = async () => {
    await must(authClient.signOut());
    navigate("/sign-in", { replace: true });
  };

  return (
    <>
      <div className="fx-ambient" aria-hidden="true">
        <div className="fx-horizon" />
      </div>
      <PopcornRain />
      <AppShell
        variant="sidebar"
        brand={{
          name: (
            <span className="flex items-center gap-2">
              <img src="/assets/icon.png" alt="" className="size-7" />
              <span className="fx-neon text-lg font-semibold tracking-tight">MediaTrove</span>
            </span>
          ),
          label: "MediaTrove",
        }}
        nav={nav}
        isActive={activeFor(location.pathname)}
        linkAs={RouterLink}
        navigate={navigate}
        onLookChange={(look) => saveLook.mutateAsync(look)}
        tools={
          <form onSubmit={submit} className="relative w-full md:w-60 lg:w-80">
            <SearchIcon className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search movies, shows, audiobooks…"
              className="pl-9"
              aria-label="Search"
            />
          </form>
        }
        user={{ name: user?.name ?? "", detail: user?.email }}
        canAdmin={user?.role === "admin"}
        onSignOut={signOut}
      >
        {/* The shell pads <main>; 76rem is the old max-w-7xl page minus its own px-8, so pages keep their width. */}
        <div className="mx-auto w-full max-w-[76rem]">
          <Outlet />
          {/* TMDB's terms ask for its logo and this notice, less prominent than our own branding (was the sidebar's foot). */}
          <footer className="mt-12 space-y-1.5 border-t pt-4 text-xs leading-snug text-muted-foreground">
            <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer" className="block w-fit">
              <img src="/tmdb.svg" alt="TMDB" className="h-2.5" />
            </a>
            <p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
            <p>
              Anime data:{" "}
              <a
                href="https://github.com/manami-project/anime-offline-database"
                target="_blank"
                rel="noreferrer"
                className="underline-offset-2 hover:underline"
              >
                anime-offline-database
              </a>{" "}
              (ODbL).
            </p>
          </footer>
        </div>
      </AppShell>
    </>
  );
}

export type Moving = { startAnimation: () => void; stopAnimation: () => void };
export type MovingIcon = ForwardRefExoticComponent<{ size?: number; className?: string } & RefAttributes<Moving>>;
