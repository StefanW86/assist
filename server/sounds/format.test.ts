import { describe, expect, it } from "vitest";
import { FLAC, MP3, MP3_SYNC, PNG, WAV } from "../testing/sounds.ts";
import { detectFormat } from "./format.ts";

describe("Formaterkennung", () => {
  it("erkennt FLAC, WAV und MP3 mit und ohne ID3 am Inhalt", () => {
    expect([FLAC, WAV, MP3, MP3_SYNC].map(detectFormat)).toEqual(["flac", "wav", "mp3", "mp3"]);
  });

  it("PNG und leere Datei sind kein Ton", () => {
    expect(detectFormat(PNG)).toBeNull();
    expect(detectFormat(new Uint8Array())).toBeNull();
    expect(detectFormat(Buffer.from("RIFF\x24\x00\x00\x00AVI LIST", "latin1"))).toBeNull();
  });
});
