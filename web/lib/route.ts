import { useSyncExternalStore } from "react";

export type Route = { view: "voice" } | { view: "settings" } | { view: "test" } | { view: "server"; id: number | "new" };

export function parseHash(hash: string): Route {
  if (hash === "#settings") return { view: "settings" };
  if (hash === "#test") return { view: "test" };
  const m = /^#settings\/server\/(?:(new)|([1-9]\d*))$/.exec(hash);
  if (m) return { view: "server", id: m[1] ? "new" : Number(m[2]) };
  return { view: "voice" };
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
