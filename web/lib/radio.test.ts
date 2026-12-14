import { describe, expect, it } from "vitest";
import { type RadioDevice, radioView } from "./radio";

const base: RadioDevice = {
  id: 1,
  name: "Küche",
  connected: true,
  hasMediaPlayer: true,
  state: "idle",
  station: null,
  volumePct: 35,
};

describe("radioView", () => {
  it("playing mit Sender: Titel und Stopp", () => {
    expect(radioView({ ...base, state: "playing", station: "WDR 2" })).toEqual({
      title: "WDR 2",
      hint: null,
      canStop: true,
      controls: true,
    });
  });
  it("playing ohne Sender: Radio läuft", () => {
    expect(radioView({ ...base, state: "playing" }).title).toBe("Radio läuft");
  });
  it("idle: Hinweis, kein Stopp", () => {
    expect(radioView(base)).toEqual({
      title: null,
      hint: "Kein Radio. Favorit wählen oder per Sprache starten.",
      canStop: false,
      controls: true,
    });
  });
  it("ohne Media Player: Hinweis, keine Regler", () => {
    expect(radioView({ ...base, hasMediaPlayer: false })).toEqual({
      title: null,
      hint: "Kein Media Player zugeordnet.",
      canStop: false,
      controls: false,
    });
  });
  it("unavailable: nicht erreichbar", () => {
    expect(radioView({ ...base, state: "unavailable" }).hint).toBe(
      "Media Player nicht erreichbar",
    );
  });
});
