import { getJson, postJson, putJson } from "./api";

export const RELOAD_MS = 5000;

export type RadioDevice = {
  id: number;
  name: string;
  connected: boolean;
  hasMediaPlayer: boolean;
  state: "playing" | "idle" | "unavailable" | null;
  station: string | null;
  volumePct: number | null;
};
export type RadioData = {
  favorites: { id: number; name: string }[];
  devices: RadioDevice[];
};

export const loadRadio = () => getJson<RadioData>("/api/radio");
export const playFavorite = (deviceId: number, favoriteId: number) =>
  postJson<unknown>(`/api/radio/${deviceId}/play`, { favoriteId });
export const stopRadio = (deviceId: number) =>
  postJson<unknown>(`/api/radio/${deviceId}/stop`, {});
export const setVolume = (deviceId: number, volumePct: number) =>
  putJson<unknown>(`/api/radio/${deviceId}/volume`, { volumePct });

export type RadioView = {
  title: string | null;
  hint: string | null;
  canStop: boolean;
  controls: boolean;
};

export function radioView(d: RadioDevice): RadioView {
  if (!d.hasMediaPlayer)
    return { title: null, hint: "Kein Media Player zugeordnet.", canStop: false, controls: false };
  if (d.state === "unavailable")
    return { title: null, hint: "Media Player nicht erreichbar", canStop: false, controls: true };
  if (d.state === "playing")
    return { title: d.station ?? "Radio läuft", hint: null, canStop: true, controls: true };
  return {
    title: null,
    hint: "Kein Radio. Favorit wählen oder per Sprache starten.",
    canStop: false,
    controls: true,
  };
}
