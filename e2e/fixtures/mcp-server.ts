import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

function buildServer(calls: string[]): McpServer {
  const server = new McpServer({ name: "e2e-fixture", version: "1.0.0" });
  server.registerTool("liste_lesen", { description: "Liste lesen", annotations: { readOnlyHint: true } }, () => (calls.push("liste_lesen"), text(JSON.stringify(["Milch"]))));
  server.registerTool("artikel_hinzufuegen", { description: "Artikel hinzufügen", inputSchema: { name: z.string() } }, ({ name }) => (calls.push("artikel_hinzufuegen"), text(`${name} hinzugefügt`)));
  server.registerTool(
    "artikel_entfernen",
    { description: "Artikel entfernen", inputSchema: { name: z.string() }, annotations: { readOnlyHint: false } },
    ({ name }) => (calls.push("artikel_entfernen"), text(`${name} entfernt`)),
  );
  return server;
}

export async function startMcpFixture(port: number): Promise<{ url: string; calls: string[]; close: () => Promise<void> }> {
  const calls: string[] = []; // ausgeführte Tool-Aufrufe
  const http = createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer e2e-token") {
      res.writeHead(401).end();
      return;
    }
    // zustandslos: pro Request ein eigener Server samt Transport
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => void transport.close());
    await buildServer(calls).connect(transport);
    await transport.handleRequest(req, res);
  });
  await new Promise<void>((resolve) => http.listen(port, "127.0.0.1", resolve));
  const { port: actual } = http.address() as AddressInfo;
  return { url: `http://127.0.0.1:${actual}/mcp`, calls, close: () => new Promise((resolve) => (http.close(() => resolve()), http.closeAllConnections())) };
}

if (import.meta.main) {
  const { url } = await startMcpFixture(Number(process.env.E2E_MCP_PORT ?? 3212));
  console.log(`MCP-Fixture läuft auf ${url}`);
}
