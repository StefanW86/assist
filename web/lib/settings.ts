import type { LiveSettings } from "../../server/settings/validate.ts";
import { deleteJson, getJson, postForm, postJson, putJson } from "./api";

export type ServerView = {
  id: number;
  name: string;
  url: string;
  description: string;
  mode: "proxy" | "direct";
  confirm: "never" | "writes" | "always";
  enabled: boolean;
  hasToken: boolean;
};

export const SAVE_FAILED = "Speichern fehlgeschlagen – bitte erneut versuchen";
export const PROMPT_MAX = 4000;

export type { LiveSettings } from "../../server/settings/validate.ts";
export type DeviceView = { id: number; name: string; enabled: boolean; mediaPlayer: string | null; createdAt: string };
export type RadioFavoriteView = { id: number; name: string; url: string };
export type RingSoundView = { id: number; name: string; format: string; size: number };
export type RingTones = { timer: number | null; alarm: number | null };
export type SettingsData = {
  prompt: string;
  servers: ServerView[];
  live: LiveSettings;
  devices: DeviceView[];
  radioFavorites: RadioFavoriteView[];
  deviceEndpoint: string | null;
  ringSounds: RingSoundView[];
  ringTones: RingTones;
};

export const loadSettings = () => getJson<SettingsData>("/api/settings");
export const saveLive = (live: LiveSettings) => putJson<void>("/api/settings/live", live);

export const createDevice = (name: string) => postJson<{ device: DeviceView; token: string }>("/api/settings/devices", { name });
export const renewDeviceToken = (id: number) => postJson<{ token: string }>(`/api/settings/devices/${id}/token`, {});
export const setDeviceEnabled = ({ id, name }: DeviceView, enabled: boolean) => putJson<DeviceView>(`/api/settings/devices/${id}`, { name, enabled });
export const renameDevice = ({ id, enabled }: DeviceView, name: string) => putJson<DeviceView>(`/api/settings/devices/${id}`, { name, enabled });
export const setDeviceMediaPlayer = ({ id, name, enabled }: DeviceView, mediaPlayer: string) =>
  putJson<DeviceView>(`/api/settings/devices/${id}`, { name, enabled, mediaPlayer });
export const deleteDevice = (id: number) => deleteJson(`/api/settings/devices/${id}`);

export const favoritesSummary = (count: number) => (count === 0 ? "Keine Favoriten" : `${count} ${count === 1 ? "Favorit" : "Favoriten"}`);

export type FavoriteInput = Pick<RadioFavoriteView, "name" | "url">;
export const createFavorite = (input: FavoriteInput) => postJson<RadioFavoriteView>("/api/settings/radio/favorites", input);
export const updateFavorite = (id: number, input: FavoriteInput) => putJson<RadioFavoriteView>(`/api/settings/radio/favorites/${id}`, input);
export const deleteFavorite = (id: number) => deleteJson(`/api/settings/radio/favorites/${id}`);

export const uploadRingSound = (name: string, file: File) => {
  const form = new FormData();
  form.set("name", name);
  form.set("file", file);
  return postForm<RingSoundView>("/api/settings/ring-sounds", form);
};
export const deleteRingSound = (id: number) => deleteJson(`/api/settings/ring-sounds/${id}`);
export const ringSoundUrl = (id: number) => `/api/settings/ring-sounds/${id}/file`;
export const saveRingTones = (tones: RingTones) => putJson<void>("/api/settings/ring-tones", tones);

/** Die Adresse für secrets.yaml; ohne Geräte-Port nur das Token. */
export const deviceAddress = (endpoint: string | null, token: string) => (endpoint ? `${endpoint}?token=${token}` : token);
export const savePrompt = (prompt: string) => putJson<void>("/api/settings/prompt", { prompt });

/** Ohne `token` behält der Server den gespeicherten Token. */
export const setServerEnabled = ({ id, name, url, description, mode, confirm }: ServerView, enabled: boolean) =>
  putJson<ServerView>(`/api/settings/servers/${id}`, { name, url, description, mode, confirm, enabled });

export type ServerInput = Pick<ServerView, "name" | "url" | "description" | "mode" | "confirm" | "enabled"> & {
  /** undefined bzw. "" = behalten, null = entfernen */
  token?: string | null;
};

export const saveServer = (id: number | "new", input: ServerInput) => {
  const body = { ...input, token: input.token === "" ? undefined : input.token };
  return id === "new" ? postJson<ServerView>("/api/settings/servers", body) : putJson<ServerView>(`/api/settings/servers/${id}`, body);
};
export const deleteServer = (id: number) => deleteJson(`/api/settings/servers/${id}`);

export type TestResult = { ok: true; tools: { name: string; readOnly: boolean }[] } | { ok: false; error: string };

/** token: String = dieser Token; sonst gespeicherter Token der `id` (falls vorhanden). */
export const testServer = (body: { url: string; token?: string; id?: number }) => postJson<TestResult>("/api/settings/servers/test", body);
