import { useSyncExternalStore } from "react";

export const SECTIONS = ["assistent", "server", "live", "geraete", "radio", "toene", "system"] as const;
export type Section = (typeof SECTIONS)[number];

export type Route = { view: "voice" } | { view: "timer" } | { view: "settings"; section?: Section } | { view: "test" } | { view: "server"; id: number | "new" };

export function parseHash(hash: string): Route {
  if (hash === "#test") return { view: "test" };
  if (hash === "#timer") return { view: "timer" };
  const server = /^#settings\/server\/(?:(new)|([1-9]\d*))$/.exec(hash);
  if (server) return { view: "server", id: server[1] ? "new" : Number(server[2]) };
  const settings = /^#settings(?:\/([^/]*))?$/.exec(hash);
  if (!settings) return { view: "voice" };
  const section = SECTIONS.find((x) => x === settings[1]);
  return section ? { view: "settings", section } : { view: "settings" };
}

const subscribe = (cb: () => void) => {
  addEventListener("hashchange", cb);
  return () => removeEventListener("hashchange", cb);
};

/** Aktuelle Ansicht aus `location.hash`; das Objekt wird nur bei geändertem Hash neu gebildet. */
export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => location.hash);
  return parseHash(hash);
}
