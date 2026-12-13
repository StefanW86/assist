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
