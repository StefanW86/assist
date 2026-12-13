// Beendet ein Gespräch ohne weitere Antwort; gemeinsam für Gerät (Server) und Browser.
const STOP = ["stopp", "stop", "halt", "abbrechen", "abbruch", "beenden", "ende", "danke", "danke schön", "dankeschön", "vielen dank", "das wars", "das war es", "das war alles", "tschüss", "tschüs", "ciao", "bis später", "sei still", "ruhe", "schon gut"];
const FILLER = ["okay", "ok", "gut", "alles klar", "nein", "super", "prima"];
const phrases = (list: string[]) => list.map((p) => p.split(" ")).sort((a, b) => b.length - a.length);
const STOP_PHRASES = phrases(STOP);
const FILLER_PHRASES = phrases(FILLER);

const startsWith = (words: string[], at: number, phrase: string[]) => phrase.every((w, i) => words[at + i] === w);

/** Wahr, wenn die Äußerung nur aus Stopp-Wörtern (und Füllwörtern wie „okay“) besteht. „Ja, danke“ zählt nicht: es kann eine Zustimmung sein. */
export function isStopPhrase(text: string): boolean {
  const words = text.toLowerCase().replace(/['’]/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  let stops = 0;
  for (let at = 0; at < words.length; ) {
    const stop = STOP_PHRASES.find((p) => startsWith(words, at, p));
    const match = stop ?? FILLER_PHRASES.find((p) => startsWith(words, at, p));
    if (!match) return false;
    if (stop) stops++;
    at += match.length;
  }
  return stops > 0;
}

/** Meldet ein Stopp-Wort erst, wenn der Text der Äußerung kurz unverändert blieb: „Stopp“ kann der Anfang von „Stopp die Musik“ sein. */
export function createStopDetector(onStop: () => void, settleMs = 700) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => clearTimeout(timer);
  return {
    text(text: string) {
      cancel();
      if (isStopPhrase(text)) timer = setTimeout(onStop, settleMs);
    },
    cancel,
  };
}
