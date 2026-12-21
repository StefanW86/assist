/** Root mean square of PCM s16le. */
export function rms(pcm: Buffer): number {
  const n = pcm.length >> 1;
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += pcm.readInt16LE(i * 2) ** 2;
  return Math.sqrt(sum / n);
}

/** Linear 16 → 24 kHz, packet by packet; keeps the last sample so packet borders stay seamless. */
export function createUpsampler(): (pcm16k: Buffer) => Buffer {
  let prev = 0; // last sample of the previous packet
  let pos3 = 0; // next output position in thirds of an input sample, relative to the packet start
  return (pcm16k) => {
    const n = pcm16k.length >> 1;
    const at = (i: number) => (i < 0 ? prev : pcm16k.readInt16LE(i * 2));
    const out: number[] = [];
    // One sample latency: interpolate between x[i-1] and x[i], so every output needs only samples already received.
    for (; pos3 < 3 * n; pos3 += 2) {
      const q3 = pos3 - 3;
      const i = Math.floor(q3 / 3);
      const frac = (q3 - 3 * i) / 3;
      out.push(Math.round(at(i) + (at(i + 1) - at(i)) * frac));
    }
    pos3 -= 3 * n;
    if (n) prev = at(n - 1);
    const buf = Buffer.alloc(out.length * 2);
    out.forEach((s, k) => buf.writeInt16LE(s, k * 2));
    return buf;
  };
}

const FULL = 32767;
const KNEE = 0.6 * FULL;

/**
 * PCM s16le um `gain` lauter. Bis zum Knie linear, darüber weich begrenzt (tanh): Spitzen werden gestaucht statt abgeschnitten,
 * so bleibt Sprache auch bei hoher Verstärkung verständlich.
 */
export function amplify(pcm: Buffer, gain: number): Buffer {
  if (gain === 1) return pcm;
  const out = Buffer.alloc(pcm.length);
  for (let i = 0; i + 1 < pcm.length; i += 2) {
    const v = pcm.readInt16LE(i) * gain;
    const a = Math.abs(v);
    const limited = a <= KNEE ? a : KNEE + (FULL - KNEE) * Math.tanh((a - KNEE) / (FULL - KNEE));
    out.writeInt16LE(Math.round(Math.sign(v) * limited), i);
  }
  return out;
}

/** Grundverstärkung, die die Stimme von GPT Live (rund −23,6 dBFS) auf den Pegel der Musik hebt. */
const VOICE_BASE_GAIN = 3;

/** Stimme am Gerät: Grundverstärkung mal Regler (`gainPct`, 100 = Normalwert). */
export function amplifyVoice(pcm: Buffer, gainPct: number): Buffer {
  return amplify(pcm, (VOICE_BASE_GAIN * gainPct) / 100);
}
