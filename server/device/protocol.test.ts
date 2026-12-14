import { describe, expect, it } from "vitest";
import { error, hello, ring, parseDeviceMessage, phase } from "./protocol.ts";

describe("ring", () => {
  it("ist exakt die Zeichenkette", () => {
    expect(ring()).toBe('{"type":"ring"}');
    expect(ring("http://192.0.2.1:3300/device/sound/abc.mp3")).toBe('{"type":"ring","url":"http://192.0.2.1:3300/device/sound/abc.mp3"}');
  });
});

describe("Geräteprotokoll", () => {
  it("hello mit Nachlauf-Fenster", () => {
    expect(hello(6000)).toBe(
      '{"type":"hello","protocol":"va-pipecat","version":1,"phase":"idle","audio":{"format":"pcm_s16le","input_sample_rate":16000,"output_sample_rate":24000,"channels":1},"capabilities":{"barge_in":true,"interim_transcripts":false,"server_phases":true},"follow_up_ms":6000,"follow_up_open_delay_ms":80,"wake_open_delay_ms":0,"playback_prebuffer_ms":120}',
    );
  });

  it("phase mit Zusatzfeldern", () => {
    expect(phase("thanks", 2, { terminal: true })).toBe('{"type":"phase","phase":"thanks","turn_id":2,"terminal":true}');
    expect(phase("listening", 1, { follow_up: true })).toBe('{"type":"phase","phase":"listening","turn_id":1,"follow_up":true}');
  });

  it("error kodiert die Meldung als Base64 (UTF-8)", () => {
    expect(error("live_failed", "Übung", 3)).toBe('{"type":"error","code":"live_failed","message_b64":"w5xidW5n","recoverable":true,"turn_id":3}');
  });

  it("parseDeviceMessage kennt Nachrichten und Aliase", () => {
    expect(["wake", "interrupt", "stop", "flush", "start", "end"].map((t) => parseDeviceMessage(`{"type":"${t}"}`))).toEqual(["wake", "interrupt", "stop", "flush", "wake", "stop"]);
    for (const t of ['{"type":"hello"}', '{"type":"ping"}', '{"type":"xyz"}', "{kaputt", "null", "42", "[]"]) expect(parseDeviceMessage(t)).toBeNull();
  });
});
