export type SoundFormat = "flac" | "mp3" | "wav";

export const MIME: Record<SoundFormat, string> = { flac: "audio/flac", mp3: "audio/mpeg", wav: "audio/wav" };

const ascii = (b: Uint8Array, start: number, text: string) => Buffer.from(b.subarray(start, start + text.length)).toString("latin1") === text;

/** Erkennt das Format am Dateikopf, nie an der Endung. */
export function detectFormat(b: Uint8Array): SoundFormat | null {
  if (ascii(b, 0, "fLaC")) return "flac";
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WAVE")) return "wav";
  if (ascii(b, 0, "ID3") || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return "mp3";
  return null;
}
