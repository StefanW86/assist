import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startMcpFixture } from "../../e2e/fixtures/mcp-server.ts";
import { testConnection } from "./test-connection.ts";

let fixture: Awaited<ReturnType<typeof startMcpFixture>>;
beforeAll(async () => {
  fixture = await startMcpFixture(0);
});
afterAll(() => fixture.close());

describe("testConnection", () => {
  it("liefert mit Token drei Tools, nur liste_lesen ist readOnly", async () => {
    expect(await testConnection(fixture.url, "e2e-token")).toEqual({
      ok: true,
      tools: [
        { name: "liste_lesen", readOnly: true },
        { name: "artikel_hinzufuegen", readOnly: false },
        { name: "artikel_entfernen", readOnly: false },
      ],
    });
  });

  it("meldet 401 bei falschem Token, ohne den Token zu nennen", async () => {
    const res = await testConnection(fixture.url, "falsch-geheim");
    expect(res).toEqual({ ok: false, error: "Server antwortet mit 401 – Token prüfen." });
  });

  it("meldet einen Port ohne Server als nicht erreichbar", async () => {
    const probe = createServer();
    await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
    const { port } = probe.address() as AddressInfo;
    await new Promise((r) => probe.close(r));
    expect(await testConnection(`http://127.0.0.1:${port}/mcp`, undefined)).toEqual({ ok: false, error: "Server nicht erreichbar." });
  });

  it("meldet einen Server ohne Antwort als Timeout", async () => {
    const sockets: Socket[] = [];
    const silent: Server = createServer((socket) => sockets.push(socket));
    await new Promise<void>((r) => silent.listen(0, "127.0.0.1", r));
    const { port } = silent.address() as AddressInfo;
    const res = await testConnection(`http://127.0.0.1:${port}/mcp`, undefined, 200);
    sockets.forEach((x) => x.destroy());
    await new Promise((r) => silent.close(r));
    expect(res).toEqual({ ok: false, error: "Keine Antwort innerhalb von 5 s." });
  });
});
