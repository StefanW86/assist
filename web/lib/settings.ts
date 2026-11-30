import { getJson, putJson } from "./api";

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

export const loadSettings = () => getJson<{ prompt: string; servers: ServerView[] }>("/api/settings");
export const savePrompt = (prompt: string) => putJson<void>("/api/settings/prompt", { prompt });

/** Ohne `token` behält der Server den gespeicherten Token. */
export const setServerEnabled = ({ id, name, url, description, mode, confirm }: ServerView, enabled: boolean) =>
  putJson<ServerView>(`/api/settings/servers/${id}`, { name, url, description, mode, confirm, enabled });
