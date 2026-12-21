import { describe, expect, it } from "vitest";
import { amplify, amplifyVoice, createUpsampler, rms } from "./audio.ts";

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

describe("amplify", () => {
  it("Faktor 1 lässt das Paket unverändert", () => {
    const buf = pcm([0, 1000, -20000, 32767]);
    expect(amplify(buf, 1).equals(buf)).toBe(true);
  });

  it("leise Abtastwerte werden genau um den Faktor lauter, das Original bleibt unberührt", () => {
    const buf = pcm([0, 1000, -2500, 6000]);
    expect(samples(amplify(buf, 3))).toEqual([0, 3000, -7500, 18000]);
    expect(samples(buf)).toEqual([0, 1000, -2500, 6000]);
  });

  it("laute Abtastwerte werden weich begrenzt: nie über Vollaussteuerung, Reihenfolge und Vorzeichen bleiben", () => {
    const input = [8000, 12000, 20000, 32767];
    const out = samples(amplify(pcm(input), 3));
    for (let i = 0; i < out.length; i++) {
      expect(out[i]).toBeGreaterThan(19000);
      expect(out[i]).toBeLessThanOrEqual(32767);
      if (i) expect(out[i]).toBeGreaterThan(out[i - 1]);
    }
    expect(samples(amplify(pcm(input.map((v) => -v)), 3))).toEqual(out.map((v) => -v));
    expect(Math.max(...samples(amplify(pcm([32767, -32768]), 8)).map(Math.abs))).toBeLessThanOrEqual(32767);
  });
});

describe("amplifyVoice", () => {
  it("100 %: Grundverstärkung 3 unter dem Knie exakt, darüber weich begrenzt, 0 bleibt 0", () => {
    expect(samples(amplifyVoice(pcm([2000, -2000, 0]), 100))).toEqual([6000, -6000, 0]);
    expect(Math.abs(samples(amplifyVoice(pcm([8000]), 100))[0] - 23850)).toBeLessThanOrEqual(30);
  });

  it("der Regler multipliziert zusätzlich: 200 % → Faktor 6", () => {
    expect(samples(amplifyVoice(pcm([1000, -1000]), 200))).toEqual([6000, -6000]);
  });
});
