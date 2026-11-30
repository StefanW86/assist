import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, expect, it } from "vitest";
import { startMcpFixture } from "./mcp-server.ts";

let fixture: Awaited<ReturnType<typeof startMcpFixture>>;
beforeAll(async () => {
  fixture = await startMcpFixture(0);
});
afterAll(() => fixture.close());

it("liefert mit Token drei Tools, liste_lesen ist readOnly", async () => {
  const client = new Client({ name: "test", version: "0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(fixture.url), { requestInit: { headers: { Authorization: "Bearer e2e-token" } } }),
  );
  const { tools } = await client.listTools();
  await client.close();
  expect(tools.map((t) => t.name).sort()).toEqual(["artikel_entfernen", "artikel_hinzufuegen", "liste_lesen"]);
  expect(tools.find((t) => t.name === "liste_lesen")?.annotations?.readOnlyHint).toBe(true);
});

it("antwortet ohne Token mit 401", async () => {
  const res = await fetch(fixture.url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  expect(res.status).toBe(401);
});
