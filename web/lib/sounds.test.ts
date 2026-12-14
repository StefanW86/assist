import { describe, expect, it } from "vitest";
import { formatSound, ringSummary } from "./sounds";

describe("formatSound", () => {
  it("nennt Format und Größe", () => {
    expect(formatSound({ format: "mp3", size: 421888 })).toBe("MP3 · 412 KB");
    expect(formatSound({ format: "wav", size: 1363149 })).toBe("WAV · 1,3 MB");
  });
});

describe("ringSummary", () => {
  const sounds = [{ id: 7, name: "Gong" }];
  it("nennt eingebaute Töne", () => {
    expect(ringSummary({ timer: null, alarm: null }, sounds)).toBe("Timer: eingebaut · Wecker: eingebaut");
  });
  it("nennt den gewählten Ton", () => {
    expect(ringSummary({ timer: null, alarm: 7 }, sounds)).toBe("Timer: eingebaut · Wecker: Gong");
  });
});
