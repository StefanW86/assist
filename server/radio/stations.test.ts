import { describe, expect, it, vi } from "vitest";
import { findStation } from "./stations.ts";

const favorites = [
  { id: 1, name: "WDR 2 Rheinland", url: "http://wdr/rheinland" },
  { id: 2, name: "WDR 2", url: "http://wdr/2" },
];
const json = (body: unknown) => new Response(JSON.stringify(body));

describe("findStation", () => {
  it("Favorit: exakter Treffer ohne Groß-/Leer-/Sonderzeichen, ohne Netz", async () => {
    const fetch = vi.fn();
    expect(await findStation("wdr2", favorites, fetch)).toEqual({ name: "WDR 2", url: "http://wdr/2" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("Favorit: Teiltreffer", async () => {
    expect(await findStation("rheinland", favorites, vi.fn())).toEqual({ name: "WDR 2 Rheinland", url: "http://wdr/rheinland" });
  });

  it("radio-browser: erster gültiger Sender, Anfrage mit name, countrycode und User-Agent", async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) =>
      json([
        { name: "a", url_resolved: "http://a", hls: 0, lastcheckok: 0 },
        { name: "b", url_resolved: "http://b", hls: 1, lastcheckok: 1 },
        { name: "1Live", url_resolved: "http://c", hls: 0, lastcheckok: 1 },
      ]),
    );
    expect(await findStation("1Live", [], fetch)).toEqual({ name: "1Live", url: "http://c" });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("name=1Live");
    expect(url).toContain("countrycode=DE");
    expect((init.headers as Record<string, string>)["User-Agent"]).toBe("assist/1.0");
  });

  it("url_resolved nur als http(s)-Adresse bis 500 Zeichen", async () => {
    const list = [
      { name: "a", url_resolved: "ftp://a", hls: 0, lastcheckok: 1 },
      { name: "b", url_resolved: null, hls: 0, lastcheckok: 1 },
      { name: "c", url_resolved: `http://${"x".repeat(494)}`, hls: 0, lastcheckok: 1 },
      { name: "d", url_resolved: `https://${"x".repeat(492)}`, hls: 0, lastcheckok: 1 },
    ];
    expect(await findStation("x", [], async () => json(list))).toEqual({ name: "d", url: list[3]!.url_resolved });
    expect(await findStation("x", [], async () => json(list.slice(0, 3)))).toEqual({ error: "station_not_found" });
  });

  it("keine Treffer: station_not_found", async () => {
    expect(await findStation("x", [], async () => json([]))).toEqual({ error: "station_not_found" });
  });

  it("Netzfehler: zweiter Host, dann search_failed", async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit): Promise<Response> => {
      throw new Error("down");
    });
    expect(await findStation("x", [], fetch)).toEqual({ error: "search_failed" });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(String(fetch.mock.calls[1]![0])).toContain("de2.api");
  });

  it("Text statt JSON: search_failed", async () => {
    expect(await findStation("x", [], async () => new Response("<html>"))).toEqual({ error: "search_failed" });
  });
});
