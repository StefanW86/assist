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

const includes = <T extends string>(list: readonly T[], v: unknown): v is T => list.includes(v as T);

export function validateServer(
  input: unknown,
  otherNames: string[],
): { ok: true; value: ServerData } | { ok: false; errors: FieldErrors } {
  const b = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const errors: FieldErrors = {};

  const name = text(b.name);
  if (!name || name.length > 40) errors.name = "Bitte einen Namen angeben (höchstens 40 Zeichen).";
  else if (otherNames.some((n) => n.toLowerCase() === name.toLowerCase()))
    errors.name = "Es gibt schon einen Server mit diesem Namen.";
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
