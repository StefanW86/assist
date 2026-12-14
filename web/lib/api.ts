export class UnauthorizedError extends Error {
  constructor() {
    super("Nicht angemeldet");
  }
}

const payload = (body: unknown): RequestInit =>
  body === undefined ? {} : body instanceof FormData ? { body } : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };

const call = (path: string, method: string, body?: unknown) =>
  fetch(path, {
    method,
    credentials: "same-origin",
    signal: AbortSignal.timeout(15_000), // ein haengender POST darf keine Tool-Aufrufe blockieren
    ...payload(body),
  });

export async function login(password: string): Promise<"ok" | "wrong" | "locked"> {
  const res = await call("/api/login", "POST", { password });
  if (res.status === 204) return "ok";
  if (res.status === 429) return "locked";
  if (res.status === 401) return "wrong";
  throw new Error(`Login fehlgeschlagen (${res.status})`);
}

export async function me(): Promise<boolean> {
  return (await call("/api/me", "GET")).status === 204;
}

/** 400 mit `{ errors }`: fertige Feldtexte vom Server. */
export class ValidationError extends Error {
  errors: Record<string, string>;
  constructor(errors: Record<string, string>) {
    super("Ungültige Eingabe");
    this.errors = errors;
  }
}

async function request<T>(path: string, method: string, body?: unknown): Promise<T> {
  const res = await call(path, method, body);
  if (res.status === 401) throw new UnauthorizedError();
  if (res.status === 400) {
    const body = await res.json().catch(() => null);
    if (body?.errors) throw new ValidationError(body.errors);
  }
  if (res.status === 413) throw new ValidationError({ file: "Die Datei ist größer als 2 MB." });
  if (!res.ok) throw new Error(`Anfrage fehlgeschlagen (${res.status})`);
  if (res.status === 204) return undefined as T; // z. B. /api/transcript: kein Body, res.json() wuerde werfen
  return (await res.json()) as T;
}

export const getJson = <T>(path: string) => request<T>(path, "GET");
export const postJson = <T>(path: string, body: unknown) => request<T>(path, "POST", body);
export const postForm = <T>(path: string, body: FormData) => request<T>(path, "POST", body);
export const putJson = <T>(path: string, body: unknown) => request<T>(path, "PUT", body);
export const deleteJson = (path: string) => request<void>(path, "DELETE");
