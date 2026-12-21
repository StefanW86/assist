import { BlockList, isIP } from "node:net";

const MODES = ["proxy", "direct"] as const;
const CONFIRMS = ["never", "writes", "always"] as const;
export type Mode = (typeof MODES)[number];
export type Confirm = (typeof CONFIRMS)[number];

/** Validated server input; token: undefined/"" = keep (PUT) or none (POST), null = remove. */
export type ServerData = {
  name: string;
  url: string;
  description: string;
  token?: string | null;
  mode: Mode;
  confirm: Confirm;
  enabled: boolean;
};
export const LIVE_MODELS = ["gpt-live-1", "gpt-live-1.1", "gpt-live-1.2"] as const;
export const BACKEND_MODELS = ["gpt-6-luna", "gpt-6-sol"] as const;
export type BackendModel = (typeof BACKEND_MODELS)[number];
export const BACKEND_EFFORTS = ["none", "low", "medium", "high"] as const;
export type BackendEffort = (typeof BACKEND_EFFORTS)[number];
export type LiveSettings = {
  model: (typeof LIVE_MODELS)[number];
  backendModel: BackendModel;
  backendEffort: BackendEffort;
  followUpS: number;
  sessionMaxS: number;
  browserIdleS: number;
  /** Verstärkung der Sprachausgabe am Gerät in Prozent (100 = unverändert). */
  deviceGainPct: number;
  deviceGreeting: boolean;
  deviceFarewell: boolean;
};
export const LIVE_DEFAULTS: LiveSettings = { model: "gpt-live-1.2", backendModel: "gpt-6-luna", backendEffort: "low", followUpS: 6, sessionMaxS: 120, browserIdleS: 20, deviceGainPct: 100, deviceGreeting: false, deviceFarewell: false };
export const isBackendModel = (v: unknown): v is BackendModel => includes(BACKEND_MODELS, v);
const LIVE_LIMITS = { followUpS: [2, 30], sessionMaxS: [30, 600], browserIdleS: [5, 300], deviceGainPct: [100, 800] } as const;
export type FieldErrors = Record<string, string>;

const INVALID = "Ungültiger Wert.";
const PRIVATE = new BlockList();
for (const [net, prefix] of [["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["127.0.0.0", 8], ["169.254.0.0", 16]] as const)
  PRIVATE.addSubnet(net, prefix, "ipv4");
PRIVATE.addSubnet("::1", 128, "ipv6");
PRIVATE.addSubnet("fc00::", 7, "ipv6");

export const URL_ERROR = "Bitte eine gültige http(s)-Adresse angeben.";

export function parseHttpUrl(v: unknown): URL | null {
  if (typeof v !== "string") return null;
  try {
    const url = new URL(v.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

function isPublicHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (host === "localhost" || host === "::" || host.endsWith(".local")) return false;
  const version = isIP(host);
  return version === 0 || !PRIVATE.check(host, version === 6 ? "ipv6" : "ipv4");
}

function includes<T extends string>(list: readonly T[], v: unknown): v is T {
  return list.includes(v as T);
}

export function validateServer(
  input: unknown,
  otherNames: string[],
): { ok: true; value: ServerData } | { ok: false; errors: FieldErrors } {
  const b = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const errors: FieldErrors = {};

  const name = text(b.name);
  const nameErr = nameError(name, otherNames, "einen Server");
  if (nameErr) errors.name = nameErr;
  const url = parseHttpUrl(b.url);
  if (!url) errors.url = URL_ERROR;
  const description = text(b.description);
  if (!description || description.length > 300) errors.description = "Bitte beschreiben, wofür der Server da ist.";
  const token = b.token;
  if (token !== undefined && token !== null && (typeof token !== "string" || token.length > 4096))
    errors.token = "Höchstens 4096 Zeichen.";
  if (!includes(MODES, b.mode)) errors.mode = INVALID;
  else if (b.mode === "direct" && url && (url.protocol !== "https:" || !isPublicHost(url.hostname)))
    errors.mode = "Braucht eine öffentliche https-Adresse. Für 192.168.… „Über Assist-Server“ wählen.";
  if (!includes(CONFIRMS, b.confirm)) errors.confirm = INVALID;
  if (typeof b.enabled !== "boolean") errors.enabled = INVALID;

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name,
      url: text(b.url),
      description,
      token: token as string | null | undefined,
      mode: b.mode as Mode,
      confirm: b.confirm as Confirm,
      enabled: b.enabled as boolean,
    },
  };
}

export function validatePrompt(prompt: unknown): string | null {
  return typeof prompt === "string" && prompt.length <= 4000 ? null : "Höchstens 4000 Zeichen.";
}

export function validateLive(input: unknown): { ok: true; value: LiveSettings } | { ok: false; errors: FieldErrors } {
  const b = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const errors: FieldErrors = {};
  if (!includes(LIVE_MODELS, b.model)) errors.model = INVALID;
  if (!isBackendModel(b.backendModel)) errors.backendModel = INVALID;
  if (!includes(BACKEND_EFFORTS, b.backendEffort)) errors.backendEffort = INVALID;
  for (const field of ["deviceGreeting", "deviceFarewell"]) if (typeof b[field] !== "boolean") errors[field] = INVALID;
  for (const [field, [min, max]] of Object.entries(LIVE_LIMITS)) {
    const v = b[field];
    if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) errors[field] = `Ganze Zahl von ${min} bis ${max}.`;
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: b as LiveSettings };
}

/** Name (bereits getrimmt): 1 bis 40 Zeichen, ohne Beachtung der Großschreibung eindeutig; `noun` im Akkusativ („einen Server“). */
function nameError(name: string, otherNames: string[], noun: string): string | null {
  if (!name || name.length > 40) return "Bitte einen Namen angeben (höchstens 40 Zeichen).";
  return otherNames.some((o) => o.toLowerCase() === name.toLowerCase()) ? `Es gibt schon ${noun} mit diesem Namen.` : null;
}

export function validateDeviceName(name: unknown, otherNames: string[]): string | null {
  return nameError(typeof name === "string" ? name.trim() : "", otherNames, "ein Gerät");
}

export const MEDIA_PLAYER_ERROR = "Format: media_player.name";
export const isMediaPlayer = (v: unknown): v is string => typeof v === "string" && /^media_player\.[a-z0-9_]+$/.test(v);

export function validateFavorite(input: unknown, otherNames: string[]): { ok: true; value: { name: string; url: string } } | { ok: false; errors: FieldErrors } {
  const b = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const name = typeof b.name === "string" ? b.name.trim() : "";
  const url = typeof b.url === "string" ? b.url.trim() : "";
  const errors: FieldErrors = {};
  const nameErr = nameError(name, otherNames, "einen Favoriten");
  if (nameErr) errors.name = nameErr;
  if (!/^https?:\/\//.test(url) || url.length > 500) errors.url = "Adresse muss mit http:// oder https:// beginnen.";
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value: { name, url } };
}
