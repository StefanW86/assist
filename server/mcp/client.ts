import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: object;
  annotations?: { readOnlyHint?: boolean };
}

export interface McpClient {
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>;
  listTools(): Promise<McpTool[]>;
  close(): Promise<void>;
}

/** timeoutMs begrenzt Verbindungsaufbau und jede Anfrage (sonst gilt der SDK-Standard von 60 s), callTimeoutMs nur Tool-Aufrufe. */
export function createMcpClient(url: string, token?: string, opts: { timeoutMs?: number; callTimeoutMs?: number } = {}): McpClient {
  let conn: Promise<Client> | undefined;
  const reqOpts = { timeout: opts.timeoutMs };
  const connect = async () => {
    const client = new Client({ name: "assist", version: "0.0.1" });
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }), reqOpts);
    return client;
  };

  // drops the broken connection so the next call reconnects
  async function run<T>(fn: (c: Client) => Promise<T>): Promise<T> {
    const current = (conn ??= connect());
    try {
      return await fn(await current);
    } catch (e) {
      if (conn === current) conn = undefined;
      current.then((c) => c.close()).catch(() => {});
      throw e;
    }
  }

  return {
    async callTool(name, args) {
      const res = await run((c) => c.callTool({ name, arguments: args }, undefined, { timeout: opts.callTimeoutMs ?? opts.timeoutMs }));
      const content = (res.content ?? []) as { type: string; text?: string }[];
      const text = content.filter((p) => p.type === "text").map((p) => p.text).join("");
      if (res.isError) throw new Error(text || "tool_error");
      try {
        return JSON.parse(text);
      } catch {
        return text;
      }
    },
    listTools: () =>
      run(async (c) => {
        const tools: McpTool[] = [];
        let cursor: string | undefined;
        do {
          const page = await c.listTools({ cursor }, reqOpts);
          tools.push(...page.tools);
          cursor = page.nextCursor;
        } while (cursor);
        return tools;
      }),
    async close() {
      const current = conn;
      conn = undefined;
      await current?.then((c) => c.close()).catch(() => {});
    },
  };
}
