// Beendet ein Gespräch ohne weitere Antwort; gemeinsam für Gerät (Server) und Browser.
const HARD = ["stopp", "stop", "halt", "abbrechen", "abbruch", "beenden", "ende", "sei still", "ruhe"];
const POLITE = ["danke", "danke schön", "dankeschön", "vielen dank", "das wars", "das war es", "das war alles", "tschüss", "tschüs", "ciao", "bis später", "schon gut"];
const FILLER = ["okay", "ok", "gut", "alles klar", "nein", "super", "prima"];
const phrases = (list: string[]) => list.map((p) => p.split(" ")).sort((a, b) => b.length - a.length);
const HARD_PHRASES = phrases(HARD);
const POLITE_PHRASES = phrases(POLITE);
const FILLER_PHRASES = phrases(FILLER);

const startsWith = (words: string[], at: number, phrase: string[]) => phrase.every((w, i) => words[at + i] === w);

export type StopClass = "polite" | "hard";

/**
 * Stopp-Klasse, wenn die Äußerung nur aus Stopp-Wörtern (und Füllwörtern wie „okay“) besteht; ein hartes Wort macht sie hart.
 * „Ja, danke“ zählt nicht: es kann eine Zustimmung sein.
 */
export function stopClass(text: string): StopClass | null {
  const words = text.toLowerCase().replace(/['’]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  let found: StopClass | null = null;
  for (let at = 0; at < words.length; ) {
    const hard = HARD_PHRASES.find((p) => startsWith(words, at, p));
    const polite = hard ? undefined : POLITE_PHRASES.find((p) => startsWith(words, at, p));
    const match = hard ?? polite ?? FILLER_PHRASES.find((p) => startsWith(words, at, p));
    if (!match) return null;
    if (hard) found = "hard";
    else if (polite) found ??= "polite";
    at += match.length;
  }
  return found;
}

export const isStopPhrase = (text: string) => stopClass(text) !== null;

/** Meldet ein Stopp-Wort erst, wenn der Text der Äußerung kurz unverändert blieb: „Stopp“ kann der Anfang von „Stopp die Musik“ sein. */
export function createStopDetector(onStop: (kind: StopClass) => void, settleMs = 700) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => clearTimeout(timer);
  return {
    text(text: string) {
      cancel();
      const kind = stopClass(text);
      if (kind) timer = setTimeout(() => onStop(kind), settleMs);
    },
    cancel,
  };
}
