import type { RingSoundView, RingTones } from "./settings";

/** „MP3 · 412 KB“ bzw. „WAV · 1,3 MB“. */
export function formatSound({ format, size }: Pick<RingSoundView, "format" | "size">): string {
  const text = size < 1024 * 1024 ? `${Math.round(size / 1024)} KB` : `${(size / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
  return `${format.toUpperCase()} · ${text}`;
}

/** Zusammenfassung für die Bereichsliste, z. B. „Timer: eingebaut · Wecker: Gong“. */
export function ringSummary(tones: RingTones, sounds: Pick<RingSoundView, "id" | "name">[]): string {
  const label = (id: number | null) => (id === null ? undefined : sounds.find((s) => s.id === id)?.name) ?? "eingebaut";
  return `Timer: ${label(tones.timer)} · Wecker: ${label(tones.alarm)}`;
}
