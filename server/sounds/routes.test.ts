import { readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import type { Config } from "../config.ts";
import { MP3, PNG, soundEnv, WAV } from "../testing/sounds.ts";

const config = { appPassword: "geheim", sessionSecret: "s3cret", dataDir: "./data", haConfirmEntities: [], haEntityAllowlist: null, liveBackendModel: "m" } as unknown as Config;
const MB = 1024 * 1024;
const NAME_TAKEN = "Es gibt schon einen Ton mit diesem Namen.";

const envs: ReturnType<typeof soundEnv>[] = [];
afterEach(() => envs.splice(0).forEach((e) => e.close()));

async function setup() {
  const env = soundEnv();
  envs.push(env);
  const app = createApp({ config, live: undefined as never, ha: { callTool: async () => null }, settings: env.settings, sounds: env.sounds, now: () => 0 });
  const login = await app.request("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "geheim" }) });
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const req = (method: string, path: string, body?: unknown, withCookie = true) =>
    app.request(path, {
      method,
      headers: { ...(body instanceof FormData || body === undefined ? {} : { "content-type": "application/json" }), ...(withCookie ? { cookie } : {}) },
      body: body instanceof FormData || body === undefined ? body : JSON.stringify(body),
    });
  const form = (name: string | null, bytes?: Uint8Array<ArrayBuffer>, filename = "mein-gong.mp3") => {
    const f = new FormData();
    if (name !== null) f.set("name", name);
    if (bytes) f.set("file", new File([bytes], filename));
    return f;
  };
  const upload = (name: string | null, bytes?: Uint8Array<ArrayBuffer>, filename?: string) => req("POST", "/api/settings/ring-sounds", form(name, bytes, filename));
  const settings = async () => (await (await req("GET", "/api/settings")).json()) as any;
  const files = () => {
    try {
      return readdirSync(env.soundDir);
    } catch {
      return [];
    }
  };
  return { env, req, upload, settings, files };
}

describe("Klingeltöne-API", () => {
  it("Upload legt den Ton unter zufälligem Namen ab und listet ihn in den Einstellungen", async () => {
    const s = await setup();
    const res = await s.upload("Gong", MP3);
    expect(res.status).toBe(201);
    const sound = (await res.json()) as any;
    expect(sound).toEqual({ id: expect.any(Number), name: "Gong", format: "mp3", size: MP3.length });
    const body = await s.settings();
    expect(body.ringSounds).toEqual([sound]);
    expect(body.ringTones).toEqual({ timer: null, alarm: null });
    const files = s.files();
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^[A-Za-z0-9_-]{43}\.mp3$/);
    expect(readFileSync(`${s.env.soundDir}/${files[0]}`)).toEqual(MP3);
    expect(JSON.stringify(body)).not.toContain("mein-gong");
    expect(readFileSync(s.env.file).includes(Buffer.from("mein-gong"))).toBe(false);
  });

  it("Töne werden nach Name sortiert", async () => {
    const s = await setup();
    await s.upload("Zirpen", WAV);
    await s.upload("amsel", MP3);
    expect((await s.settings()).ringSounds.map((x: any) => [x.name, x.format])).toEqual([["amsel", "mp3"], ["Zirpen", "wav"]]);
  });

  it("ungültige Uploads → 400 mit Feldfehler, keine neue Datei", async () => {
    const s = await setup();
    await s.upload("Gong", MP3);
    const cases: [() => ReturnType<typeof s.upload>, Record<string, string>][] = [
      [() => s.upload("gong", MP3), { name: NAME_TAKEN }],
      [() => s.upload("Bild", PNG, "bild.mp3"), { file: "Nur FLAC, MP3 oder WAV." }],
      [() => s.upload("Leer", new Uint8Array()), { file: "Nur FLAC, MP3 oder WAV." }],
      [() => s.upload("Groß", Buffer.concat([MP3, Buffer.alloc(2 * MB + 1 - MP3.length)])), { file: "Die Datei ist größer als 2 MB." }],
      [() => s.upload("Ohne"), { file: "Bitte eine Datei wählen." }],
      [() => s.upload("  ", MP3), { name: "Bitte einen Namen angeben (höchstens 40 Zeichen)." }],
      [() => s.upload(null, MP3), { name: "Bitte einen Namen angeben (höchstens 40 Zeichen)." }],
      [() => s.upload("x".repeat(41), MP3), { name: "Bitte einen Namen angeben (höchstens 40 Zeichen)." }],
    ];
    for (const [res, errors] of cases) {
      const r = await res();
      expect(r.status).toBe(400);
      expect(await r.json()).toEqual({ errors });
    }
    expect(s.files()).toHaveLength(1);
  });

  it("höchstens 20 Töne", async () => {
    const s = await setup();
    for (let i = 1; i <= 20; i++) expect((await s.upload(`Ton ${i}`, MP3)).status).toBe(201);
    const r = await s.upload("Ton 21", MP3);
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ errors: { file: "Höchstens 20 Töne." } });
    expect(s.files()).toHaveLength(20);
  });

  it("Körper über 3 MB → 413", async () => {
    const s = await setup();
    const r = await s.upload("Riesig", Buffer.concat([MP3, Buffer.alloc(3 * MB)]));
    expect(r.status).toBe(413);
    expect(s.files()).toHaveLength(0);
  });

  it("Auswahl, Abrufen und Löschen", async () => {
    const s = await setup();
    const gong = (await (await s.upload("Gong", MP3)).json()) as any;
    expect((await s.req("PUT", "/api/settings/ring-tones", { timer: gong.id, alarm: null })).status).toBe(204);
    expect((await s.settings()).ringTones).toEqual({ timer: gong.id, alarm: null });

    const bad = await s.req("PUT", "/api/settings/ring-tones", { timer: gong.id + 99, alarm: null });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ errors: { timer: "Ton nicht gefunden." } });
    const badAlarm = await s.req("PUT", "/api/settings/ring-tones", { timer: null, alarm: "x" });
    expect(await badAlarm.json()).toEqual({ errors: { alarm: "Ton nicht gefunden." } });
    expect((await s.settings()).ringTones).toEqual({ timer: gong.id, alarm: null });

    const file = await s.req("GET", `/api/settings/ring-sounds/${gong.id}/file`);
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("audio/mpeg");
    expect(Buffer.from(await file.arrayBuffer())).toEqual(MP3);

    expect((await s.req("DELETE", `/api/settings/ring-sounds/${gong.id}`)).status).toBe(204);
    expect(s.files()).toHaveLength(0);
    const after = await s.settings();
    expect(after.ringSounds).toEqual([]);
    expect(after.ringTones).toEqual({ timer: null, alarm: null });
    expect((await s.req("DELETE", `/api/settings/ring-sounds/${gong.id}`)).status).toBe(404);
    expect((await s.req("GET", `/api/settings/ring-sounds/${gong.id}/file`)).status).toBe(404);
  });

  it("ohne Login → 401 für alle neuen Routen und die Einstellungen", async () => {
    const s = await setup();
    const gong = (await (await s.upload("Gong", MP3)).json()) as any;
    const calls: [string, string, unknown?][] = [
      ["POST", "/api/settings/ring-sounds", (() => { const f = new FormData(); f.set("name", "X"); f.set("file", new File([MP3], "x.mp3")); return f; })()],
      ["DELETE", `/api/settings/ring-sounds/${gong.id}`],
      ["GET", `/api/settings/ring-sounds/${gong.id}/file`],
      ["PUT", "/api/settings/ring-tones", { timer: null, alarm: null }],
      ["GET", "/api/settings"],
      ["PUT", "/api/settings/prompt", { prompt: "x" }],
    ];
    for (const [method, path, body] of calls) expect((await s.req(method, path, body, false)).status, `${method} ${path}`).toBe(401);
    expect(s.files()).toHaveLength(1);
  });
});
