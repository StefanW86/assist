import { describe, expect, it } from "vitest";
import { isRadioStop } from "./intent.ts";

describe("isRadioStop", () => {
  it.each(["Stoppe die Wiedergabe", "stoppe Radio", "Stopp Wiedergabe auf dem Media Player", "Mach das Radio aus.", "Musik aus", "Ich stoppe Radio", "Radio bitte anhalten", "Beende die Musik"])("„%s“ → ja", (text) => {
    expect(isRadioStop(text)).toBe(true);
  });

  it.each(["Radio 90s 90s", "Spiele WDR 2", "Stopp", "Mach das Licht aus", "Mach das Licht aus und das Radio an", "Wiedergabe", "Stelle das Radio leiser", "Wie heißt der Sender?", "Starte die Wiedergabe"])("„%s“ → nein", (text) => {
    expect(isRadioStop(text)).toBe(false);
  });
});
