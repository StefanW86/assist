import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startMcpFixture } from "../../e2e/fixtures/mcp-server.ts";
import { createApp, type AppDeps } from "../app.ts";
import type { Config } from "../config.ts";
import { openSettingsStore, type SettingsStore } from "./store.ts";

const KEY = "ab".repeat(32);
const config: Config = {
  openaiApiKey: "k",
  appPassword: "geheim",
  sessionSecret: "s3cret",
  haMcpUrl: "http://ha",
  haConfirmEntities: [],
  haEntityAllowlist: null,
  liveBackendModel: "m",
  port: 8080,
  settingsKey: KEY,
  dataDir: "./data", liveWsUrl: "wss://live.test/sessions", liveWarm: false,
};
const server = {
  name: "MyPantry",
  url: "http://192.168.178.40:8086/mcp",
  description: "Vorräte",
  mode: "proxy",
  confirm: "writes",
  enabled: true,
};

const dirs: string[] = [];
const stores: SettingsStore[] = [];
afterEach(() => {
  stores.splice(0).forEach((s) => s.close());
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});
const newDir = () => {
  const d = mkdtempSync(join(tmpdir(), "assist-settings-"));
  dirs.push(d);
  return d;
};

async function setup(dir = newDir(), extra: Partial<AppDeps> = {}, cfg: Partial<Config> = {}) {
  const file = join(dir, "db", "assist.db");
  const store = openSettingsStore(file, KEY);
  stores.push(store);
  const app = createApp({ config: { ...config, ...cfg }, live: undefined as never, ha: { callTool: async () => null }, settings: store, now: () => 0, ...extra });
  const login = await app.request("/api/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "geheim" }),
  });
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const req = (method: string, path: string, body?: unknown, withCookie = true) =>
    app.request(path, {
      method,
      headers: { "content-type": "application/json", ...(withCookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const create = async (body: unknown) => {
    const r = await req("POST", "/api/settings/servers", body);
    expect(r.status).toBe(201);
    return r.json() as Promise<any>;
  };
  return { dir, file, store, req, create };
}

describe("Settings-API", () => {
  it("Server mit Token bleibt nach Neustart erhalten, Token verschlüsselt", async () => {
    const a = await setup();
    const created = await a.create({ ...server, token: "geheim" });
    a.store.close();
    stores.splice(stores.indexOf(a.store), 1);

    const b = await setup(a.dir);
    const res = await b.req("GET", "/api/settings");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      prompt: "",
      servers: [{ id: created.id, name: "MyPantry", url: server.url, description: "Vorräte", mode: "proxy", confirm: "writes", enabled: true, hasToken: true }],
      live: b.store.getLive(),
      devices: [], radioFavorites: [],
      deviceEndpoint: null,
      ringSounds: [],
      ringTones: { timer: null, alarm: null },
    });
    expect(readFileSync(b.file).includes(Buffer.from("geheim"))).toBe(false);
    expect(b.store.getServerSecret(created.id)).toBe("geheim");
  });

  it("Ändern, Ausschalten und Löschen bleiben nach Neustart erhalten", async () => {
    const a = await setup();
    const keep = await a.create({ ...server, name: "Zeta" });
    const gone = await a.create({ ...server, name: "alpha" });
    expect((await a.req("PUT", `/api/settings/servers/${keep.id}`, { ...server, name: "Beta", enabled: false, confirm: "always" })).status).toBe(200);
    expect((await a.req("DELETE", `/api/settings/servers/${gone.id}`)).status).toBe(204);
    expect((await a.req("PUT", "/api/settings/prompt", { prompt: "Sei knapp." })).status).toBe(204);
    a.store.close();
    stores.splice(stores.indexOf(a.store), 1);

    const b = await setup(a.dir);
    const body = (await (await b.req("GET", "/api/settings")).json()) as any;
    expect(body.prompt).toBe("Sei knapp.");
    expect(body.servers).toEqual([{ id: keep.id, name: "Beta", url: server.url, description: "Vorräte", mode: "proxy", confirm: "always", enabled: false, hasToken: false }]);
  });

  it("GET sortiert nach Name", async () => {
    const s = await setup();
    await s.create({ ...server, name: "zulu" });
    await s.create({ ...server, name: "Alpha" });
    const body = (await (await s.req("GET", "/api/settings")).json()) as any;
    expect(body.servers.map((x: any) => x.name)).toEqual(["Alpha", "zulu"]);
  });

  it("keine Antwort enthält den Token", async () => {
    const s = await setup();
    const post = await s.req("POST", "/api/settings/servers", { ...server, token: "TOKEN-123" });
    const created = (await post.clone().json()) as any;
    const put = await s.req("PUT", `/api/settings/servers/${created.id}`, { ...server, token: "TOKEN-456" });
    const get = await s.req("GET", "/api/settings");
    for (const r of [post, put, get]) {
      const text = await r.text();
      expect(text).not.toContain("TOKEN-123");
      expect(text).not.toContain("TOKEN-456");
    }
  });

  it("PUT: Token fehlt/leer = behalten, null = entfernen, String = ersetzen", async () => {
    const s = await setup();
    const { id } = await s.create({ ...server, token: "alt" });
    const put = async (token?: unknown) => {
      const r = await s.req("PUT", `/api/settings/servers/${id}`, token === undefined ? server : { ...server, token });
      expect(r.status).toBe(200);
      return r.json() as Promise<any>;
    };
    expect((await put()).hasToken).toBe(true);
    expect(s.store.getServerSecret(id)).toBe("alt");
    expect((await put("")).hasToken).toBe(true);
    expect(s.store.getServerSecret(id)).toBe("alt");
    expect((await put("neu")).hasToken).toBe(true);
    expect(s.store.getServerSecret(id)).toBe("neu");
    expect((await put(null)).hasToken).toBe(false);
    expect(s.store.getServerSecret(id)).toBeNull();
  });

  it("POST mit leerem Token = kein Token", async () => {
    const s = await setup();
    const created = await s.create({ ...server, token: "" });
    expect(created.hasToken).toBe(false);
  });

  it("POST/PUT ungültig -> 400 mit Fehlern je Feld, auch Duplikat", async () => {
    const s = await setup();
    const { id } = await s.create(server);
    const other = await s.create({ ...server, name: "Andere" });
    const r = await s.req("POST", "/api/settings/servers", { ...server, name: "mypantry", url: "ftp://x" });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({
      errors: { name: "Es gibt schon einen Server mit diesem Namen.", url: "Bitte eine gültige http(s)-Adresse angeben." },
    });
    const dup = await s.req("PUT", `/api/settings/servers/${other.id}`, { ...server, name: "MYPANTRY" });
    expect(dup.status).toBe(400);
    // eigener Name zählt beim Ändern nicht als Duplikat
    expect((await s.req("PUT", `/api/settings/servers/${id}`, { ...server, name: "mypantry" })).status).toBe(200);
  });

  it("Prompt mit 4000 Zeichen -> 204, mit 4001 -> 400", async () => {
    const s = await setup();
    expect((await s.req("PUT", "/api/settings/prompt", { prompt: "x".repeat(4000) })).status).toBe(204);
    const r = await s.req("PUT", "/api/settings/prompt", { prompt: "x".repeat(4001) });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ errors: { prompt: "Höchstens 4000 Zeichen." } });
  });

  it("unbekannte ID -> 404", async () => {
    const s = await setup();
    expect((await s.req("DELETE", "/api/settings/servers/999")).status).toBe(404);
    expect((await s.req("PUT", "/api/settings/servers/999", server)).status).toBe(404);
    expect((await s.req("PUT", "/api/settings/servers/abc", server)).status).toBe(404);
  });

  it("ohne Login -> 401, auch bestehende geschützte Routen", async () => {
    const s = await setup();
    const calls: [string, string, unknown?][] = [
      ["GET", "/api/settings"],
      ["PUT", "/api/settings/prompt", { prompt: "x" }],
      ["POST", "/api/settings/servers", server],
      ["PUT", "/api/settings/servers/1", server],
      ["DELETE", "/api/settings/servers/1"],
      ["POST", "/api/session", { sdp: "v=0" }],
      ["POST", "/api/tools/ha_search", { query: "licht" }],
    ];
    for (const [method, path, body] of calls) expect((await s.req(method, path, body, false)).status, `${method} ${path}`).toBe(401);
  });

  describe("POST /settings/servers/test", () => {
    it("nutzt ohne Token den gespeicherten Token der id", async () => {
      const fx = await startMcpFixture(0);
      try {
        const s = await setup();
        const created = await s.create({ ...server, url: fx.url, token: "e2e-token" });
        const res = await s.req("POST", "/api/settings/servers/test", { id: created.id, url: fx.url });
        expect(await res.json()).toMatchObject({ ok: true, tools: [{ name: "liste_lesen", readOnly: true }, {}, {}] });
        const given = await s.req("POST", "/api/settings/servers/test", { url: fx.url, token: "falsch-geheim" });
        const text = await given.text();
        expect(JSON.parse(text)).toEqual({ ok: false, error: "Server antwortet mit 401 – Token prüfen." });
        expect(text).not.toContain("falsch-geheim");
      } finally {
        await fx.close();
      }
    });

    it("token null (Entfernen gewählt) testet ohne gespeicherten Token", async () => {
      const fx = await startMcpFixture(0);
      try {
        const s = await setup();
        const created = await s.create({ ...server, url: fx.url, token: "e2e-token" });
        const res = await s.req("POST", "/api/settings/servers/test", { id: created.id, url: fx.url, token: null });
        expect(await res.json()).toEqual({ ok: false, error: "Server antwortet mit 401 – Token prüfen." });
      } finally {
        await fx.close();
      }
    });

    it("lehnt eine ungültige URL mit 400 ab", async () => {
      const s = await setup();
      const res = await s.req("POST", "/api/settings/servers/test", { url: "ftp://x" });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ errors: { url: "Bitte eine gültige http(s)-Adresse angeben." } });
    });
  });
});

describe("Live-Einstellungen und Geräte", () => {
  it("leere DB: Standardwerte, keine Geräte, kein Geräte-Endpunkt", async () => {
    const s = await setup();
    const body = (await (await s.req("GET", "/api/settings")).json()) as any;
    expect(body.live).toEqual({ model: "gpt-live-1.2", backendModel: "gpt-6-luna", backendEffort: "low", followUpS: 6, sessionMaxS: 120, browserIdleS: 20, deviceGainPct: 100, deviceGreeting: false, deviceFarewell: false });
    expect(body.devices).toEqual([]);
    expect(body.deviceEndpoint).toBeNull();
  });

  it("Geräte-Endpunkt aus DEVICE_BIND und DEVICE_PORT", async () => {
    const s = await setup(undefined, {}, { deviceBind: "192.168.1.5", devicePort: 8099 });
    expect(((await (await s.req("GET", "/api/settings")).json()) as any).deviceEndpoint).toBe("ws://192.168.1.5:8099/device/ws");
  });

  it("PUT /settings/live: ein Fehler je Feld, gültige Werte werden gespeichert", async () => {
    const s = await setup();
    const bad = await s.req("PUT", "/api/settings/live", { model: "x", backendModel: "gpt-5", backendEffort: "max", followUpS: 1, sessionMaxS: 601, browserIdleS: 4, deviceGainPct: 801, deviceGreeting: "ja" });
    expect(bad.status).toBe(400);
    expect(Object.keys(((await bad.json()) as any).errors).sort()).toEqual(["backendEffort", "backendModel", "browserIdleS", "deviceFarewell", "deviceGainPct", "deviceGreeting", "followUpS", "model", "sessionMaxS"]);
    const live = { model: "gpt-live-1", backendModel: "gpt-6-sol", backendEffort: "high", followUpS: 2, sessionMaxS: 600, browserIdleS: 300, deviceGainPct: 800, deviceGreeting: true, deviceFarewell: true };
    expect((await s.req("PUT", "/api/settings/live", live)).status).toBe(204);
    expect(((await (await s.req("GET", "/api/settings")).json()) as any).live).toEqual(live);
  });

  it("PUT /settings/live: fehlender oder falscher Schalter bzw. fremdes Backend-Modell → 400, nichts gespeichert", async () => {
    const s = await setup();
    const before = s.store.getLive();
    const ok = { ...before, followUpS: 9, deviceGreeting: true, deviceFarewell: true };
    const { deviceFarewell: _, ...missing } = ok;
    const { backendEffort: __, ...noEffort } = ok;
    for (const [body, field] of [[missing, "deviceFarewell"], [noEffort, "backendEffort"], [{ ...ok, deviceGreeting: 1 }, "deviceGreeting"], [{ ...ok, backendModel: "gpt-live-1" }, "backendModel"]] as const) {
      const res = await s.req("PUT", "/api/settings/live", body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ errors: { [field]: "Ungültiger Wert." } });
    }
    expect(s.store.getLive()).toEqual(before);
  });

  it("PUT /settings/live trennt verbundene Geräte nur, wenn sich followUpS ändert", async () => {
    const changed: number[] = [];
    const s = await setup(undefined, { onDeviceChanged: (id) => void changed.push(id) });
    const a = s.store.createDevice("Küche").device;
    const b = s.store.createDevice("Flur").device;
    const live = s.store.getLive();
    expect((await s.req("PUT", "/api/settings/live", { ...live, sessionMaxS: live.sessionMaxS + 1 })).status).toBe(204);
    expect(changed).toEqual([]);
    expect((await s.req("PUT", "/api/settings/live", { ...live, followUpS: live.followUpS + 1 })).status).toBe(204);
    expect(changed.sort()).toEqual([a.id, b.id].sort());
  });

  it("Gerät anlegen: Token nur in der Antwort, Name eindeutig", async () => {
    const s = await setup();
    const res = await s.req("POST", "/api/settings/devices", { name: "Küche" });
    expect(res.status).toBe(201);
    const { device, token } = (await res.json()) as any;
    expect(token.length).toBeGreaterThanOrEqual(43);
    const list = (await (await s.req("GET", "/api/settings")).json()) as any;
    expect(list.devices).toEqual([{ id: device.id, name: "Küche", enabled: true, mediaPlayer: null, createdAt: expect.any(String) }]);
    expect(JSON.stringify(list)).not.toContain(token);
    expect((await s.req("POST", "/api/settings/devices", { name: "küche" })).status).toBe(400);
    expect((await s.req("POST", "/api/settings/devices", { name: "" })).status).toBe(400);
  });

  it("Token erneuern, umbenennen/sperren, löschen; unbekannte ID 404", async () => {
    const s = await setup();
    const { device, token } = (await (await s.req("POST", "/api/settings/devices", { name: "Bad" })).json()) as any;
    const renewed = (await (await s.req("POST", `/api/settings/devices/${device.id}/token`)).json()) as any;
    expect(renewed.token).not.toBe(token);
    const put = await s.req("PUT", `/api/settings/devices/${device.id}`, { name: "Flur", enabled: false });
    expect(await put.json()).toMatchObject({ id: device.id, name: "Flur", enabled: false });
    expect((await s.req("PUT", `/api/settings/devices/${device.id}`, { name: "", enabled: true })).status).toBe(400);
    expect((await s.req("DELETE", `/api/settings/devices/${device.id}`)).status).toBe(204);
    expect((await s.req("DELETE", `/api/settings/devices/${device.id}`)).status).toBe(404);
    expect((await s.req("POST", "/api/settings/devices/99/token")).status).toBe(404);
    expect((await s.req("PUT", "/api/settings/devices/99", { name: "A", enabled: true })).status).toBe(404);
  });

  it("onDeviceChanged: bei Token erneuern, Sperren, Löschen – nicht beim Umbenennen", async () => {
    const calls: number[] = [];
    const s = await setup(undefined, { onDeviceChanged: (id) => calls.push(id) });
    const { device } = (await (await s.req("POST", "/api/settings/devices", { name: "Bad" })).json()) as any;
    const url = `/api/settings/devices/${device.id}`;
    await s.req("PUT", url, { name: "Neu", enabled: true });
    expect(calls).toEqual([]);
    await s.req("POST", `${url}/token`);
    await s.req("PUT", url, { name: "Neu", enabled: false });
    await s.req("DELETE", url);
    expect(calls).toEqual([device.id, device.id, device.id]);
  });

  it("ohne Login antworten alle neuen Routen mit 401", async () => {
    const s = await setup();
    for (const [m, p] of [["PUT", "/api/settings/live"], ["POST", "/api/settings/devices"], ["POST", "/api/settings/devices/1/token"], ["PUT", "/api/settings/devices/1"], ["DELETE", "/api/settings/devices/1"]])
      expect((await s.req(m, p, {}, false)).status).toBe(401);
  });

  it("Media Player je Gerät: speichern, behalten, leeren, ungültig abweisen", async () => {
    const s = await setup();
    const { device } = (await (await s.req("POST", "/api/settings/devices", { name: "Küche" })).json()) as any;
    const put = (body: unknown) => s.req("PUT", `/api/settings/devices/${device.id}`, { name: "Küche", enabled: true, ...(body as object) });
    const mediaPlayer = async () => ((await (await s.req("GET", "/api/settings")).json()) as any).devices[0].mediaPlayer;

    expect((await put({ mediaPlayer: "media_player.kueche" })).status).toBe(200);
    expect(await mediaPlayer()).toBe("media_player.kueche");
    expect((await put({})).status).toBe(200);
    expect(await mediaPlayer()).toBe("media_player.kueche");
    for (const bad of ["light.kueche", "media_player.Küche", 5]) {
      const res = await put({ mediaPlayer: bad });
      expect(res.status).toBe(400);
      expect(((await res.json()) as any).errors.mediaPlayer).toBe("Format: media_player.name");
    }
    expect(await mediaPlayer()).toBe("media_player.kueche");
    expect((await put({ mediaPlayer: "" })).status).toBe(200);
    expect(await mediaPlayer()).toBeNull();
  });

  it("Radio-Favoriten: anlegen, prüfen, ändern, löschen", async () => {
    const s = await setup();
    const res = await s.req("POST", "/api/settings/radio/favorites", { name: "WDR 2", url: "https://wdr.de/2" });
    expect(res.status).toBe(201);
    const fav = (await res.json()) as any;
    expect(fav).toEqual({ id: expect.any(Number), name: "WDR 2", url: "https://wdr.de/2" });
    const list = async () => ((await (await s.req("GET", "/api/settings")).json()) as any).radioFavorites;
    expect(await list()).toEqual([fav]);

    const dup = await s.req("POST", "/api/settings/radio/favorites", { name: "wdr 2", url: "https://x.de" });
    expect(dup.status).toBe(400);
    expect(((await dup.json()) as any).errors.name).toBe("Es gibt schon einen Favoriten mit diesem Namen.");
    for (const url of ["ftp://x", "antenne.de/stream", "http://a.de/" + "x".repeat(490)]) {
      const bad = await s.req("POST", "/api/settings/radio/favorites", { name: "A", url });
      expect(bad.status).toBe(400);
      expect(((await bad.json()) as any).errors.url).toBe("Adresse muss mit http:// oder https:// beginnen.");
    }
    expect(((await (await s.req("POST", "/api/settings/radio/favorites", { name: "", url: "http://a.de" })).json()) as any).errors.name).toBe(
      "Bitte einen Namen angeben (höchstens 40 Zeichen).",
    );

    const upd = await s.req("PUT", `/api/settings/radio/favorites/${fav.id}`, { name: "WDR 2 Rheinland", url: "http://wdr.de/r" });
    expect(upd.status).toBe(200);
    expect(await upd.json()).toEqual({ id: fav.id, name: "WDR 2 Rheinland", url: "http://wdr.de/r" });
    expect((await s.req("PUT", `/api/settings/radio/favorites/${fav.id}`, { name: "WDR 2 Rheinland", url: "http://wdr.de/r2" })).status).toBe(200);
    expect((await s.req("PUT", "/api/settings/radio/favorites/999", { name: "A", url: "http://a.de" })).status).toBe(404);
    expect((await s.req("DELETE", `/api/settings/radio/favorites/${fav.id}`)).status).toBe(204);
    expect((await s.req("DELETE", `/api/settings/radio/favorites/${fav.id}`)).status).toBe(404);
    expect(await list()).toEqual([]);
    for (const [m, p] of [["POST", "/api/settings/radio/favorites"], ["PUT", "/api/settings/radio/favorites/1"], ["DELETE", "/api/settings/radio/favorites/1"]])
      expect((await s.req(m, p, {}, false)).status).toBe(401);
  });
});
