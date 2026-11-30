import { ErrorCode } from "@modelcontextprotocol/sdk/types.js";
import { createMcpClient } from "./client.ts";

export type TestResult = { ok: true; tools: { name: string; readOnly: boolean }[] } | { ok: false; error: string };

const TIMEOUT_MS = 5000;

function describe(e: unknown, token: string | undefined): string {
  const err = e as { code?: number | string; name?: string; message?: string; cause?: { code?: string } };
  if (err.code === 401 || err.code === 403) return `Server antwortet mit ${err.code} – Token prüfen.`;
  if (err.code === ErrorCode.RequestTimeout) return "Keine Antwort innerhalb von 5 s.";
  if (["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"].includes(err.cause?.code ?? "")) return "Server nicht erreichbar.";
  const msg = (err.message ?? "unbekannt").replaceAll(token || "\0", "***");
  return `Verbindung fehlgeschlagen (${msg}).`;
}

export async function testConnection(url: string, token: string | undefined, timeoutMs = TIMEOUT_MS): Promise<TestResult> {
  const client = createMcpClient(url, token, { timeoutMs });
  try {
    const tools = await client.listTools();
    return { ok: true, tools: tools.map((t) => ({ name: t.name, readOnly: t.annotations?.readOnlyHint === true })) };
  } catch (e) {
    return { ok: false, error: describe(e, token) };
  } finally {
    await client.close();
  }
}
