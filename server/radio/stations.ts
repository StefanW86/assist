import type { RadioFavorite } from "../settings/store.ts";

export type Station = { name: string; url: string };
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export type StationResult = Station | { error: "station_not_found" | "search_failed" };

const HOSTS = ["de1", "de2"];
const TIMEOUT_MS = 5000;
const MAX_URL = 500;
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const isStreamUrl = (u: unknown) => typeof u === "string" && u.length <= MAX_URL && /^https?:\/\//.test(u);

function fromFavorites(query: string, favorites: RadioFavorite[]): Station | null {
  const q = norm(query);
  const hit = favorites.find((f) => norm(f.name) === q) ?? favorites.find((f) => norm(f.name).includes(q));
  return hit ? { name: hit.name, url: hit.url } : null;
}

/** Favoriten zuerst, sonst radio-browser.info (nur Deutschland); der zweite Host nur bei Netzfehler. */
export async function findStation(query: string, favorites: RadioFavorite[], fetchFn: Fetch = fetch): Promise<StationResult> {
  const favorite = norm(query) ? fromFavorites(query, favorites) : null;
  if (favorite) return favorite;

  const path = `/json/stations/search?name=${encodeURIComponent(query)}&countrycode=DE&hidebroken=true&order=clickcount&reverse=true&limit=5`;
  for (const host of HOSTS) {
    let res: Response;
    try {
      res = await fetchFn(`https://${host}.api.radio-browser.info${path}`, { headers: { "User-Agent": "assist/1.0" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      continue;
    }
    try {
      if (!res.ok) return { error: "search_failed" };
      const list = (await res.json()) as { name: string; url_resolved: string; hls: number; lastcheckok: number }[];
      const hit = list.find((s) => s.lastcheckok === 1 && s.hls === 0 && isStreamUrl(s.url_resolved));
      return hit ? { name: hit.name, url: hit.url_resolved } : { error: "station_not_found" };
    } catch {
      return { error: "search_failed" };
    }
  }
  return { error: "search_failed" };
}
