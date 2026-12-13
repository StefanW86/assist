import { describe, expect, it } from "vitest";
import { createUpsampler, rms } from "./audio.ts";

const pcm = (samples: number[]) => {
  const buf = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => buf.writeInt16LE(s, i * 2));
  return buf;
};
const samples = (buf: Buffer) => Array.from({ length: buf.length / 2 }, (_, i) => buf.readInt16LE(i * 2));
const sine1k16k = (n: number) => pcm(Array.from({ length: n }, (_, i) => Math.round(10000 * Math.sin((2 * Math.PI * 1000 * i) / 16000 + 0.3))));

describe("createUpsampler", () => {
  it("macht aus 640 Abtastwerten 960", () => {
    expect(createUpsampler()(Buffer.alloc(1280)).length).toBe(1920);
  });

  it("1-kHz-Sinus bleibt 1 kHz (Nulldurchgänge)", () => {
    const out = samples(createUpsampler()(sine1k16k(640))); // 40 ms
    let crossings = 0;
    for (let i = 1; i < out.length; i++) if (Math.sign(out[i]) !== Math.sign(out[i - 1])) crossings++;
    // 1 kHz über 40 ms = 80 Nulldurchgänge; der Start bei 0 darf einen kosten bzw. hinzufügen
    expect(crossings).toBeGreaterThanOrEqual(79);
    expect(crossings).toBeLessThanOrEqual(81);
  });

  it("zwei Pakete nacheinander ergeben dasselbe wie eines am Stück", () => {
    const whole = sine1k16k(641);
    const split = createUpsampler();
    const parts = Buffer.concat([split(whole.subarray(0, 2 * 333)), split(whole.subarray(2 * 333))]);
    expect(parts.equals(createUpsampler()(whole))).toBe(true);
  });
});

describe("rms", () => {
  it("Nullen = 0, Vollaussteuerung-Rechteck = 32767", () => {
    expect(rms(Buffer.alloc(960))).toBe(0);
    expect(rms(pcm([32767, -32767, 32767, -32767]))).toBe(32767);
  });
});
