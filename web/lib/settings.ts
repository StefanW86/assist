import { deleteJson, getJson, postJson, putJson } from "./api";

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
