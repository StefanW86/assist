const STOP = /(^|\s)(stopp|stop|stoppe|stoppen|stoppt|aus|ausmachen|ausschalten|anhalten|beende|beenden|pause|pausiere|pausieren)(\s|$)/;
const TARGET = /(^|\s)(radio|musik|wiedergabe|sender|lied|media player|mediaplayer)(\s|$)/;
const OTHER = /(^|\s)(an|ein|anmachen|einschalten|starte|starten|spiele|spiel|spielen)(\s|$)/;

/**
 * Erkennt einen Satz, der das Radio stoppen soll („Stoppe die Wiedergabe“, „Radio aus“).
 * Das Sprachmodell sagt solche Sätze oft nur an, ohne zu delegieren; der Server stoppt deshalb selbst.
 */
export function isRadioStop(text: string): boolean {
  const t = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return STOP.test(t) && TARGET.test(t) && !OTHER.test(t);
}
