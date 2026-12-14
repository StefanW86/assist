import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStopDetector, isStopPhrase, stopClass } from "./stopWords.ts";

describe("isStopPhrase", () => {
  it.each(["Stopp", "stop!", " Stopp. ", "Danke, beende", "Danke", "Okay, danke.", "Vielen Dank", "Das war's", "Das wars, danke", "Tschüss!", "Nein, danke", "Abbrechen", "Halt", "Sei still", "Danke, das war alles"])(
    "%s beendet",
    (text) => expect(isStopPhrase(text)).toBe(true),
  );

  it.each(["", "Stopp die Musik", "Ja, danke", "Danke, und wie wird das Wetter?", "Halt das Tor an", "Stoppuhr auf fünf Minuten", "Mach das Licht aus"])("%s beendet nicht", (text) =>
    expect(isStopPhrase(text)).toBe(false),
  );
});

describe("stopClass", () => {
  it.each(["Danke", "Okay, tschüss", "Vielen Dank", "Das war's", "Schon gut", "Bis später"])("%s ist höflich", (text) => expect(stopClass(text)).toBe("polite"));
  it.each(["Stopp", "Sei still", "Stopp, danke", "Danke, Ruhe", "Abbrechen", "Ende"])("%s ist hart", (text) => expect(stopClass(text)).toBe("hard"));
  it.each(["Ja, danke", "Stopp die Musik", ""])("%s ist kein Stopp-Wort", (text) => expect(stopClass(text)).toBeNull());
});

describe("createStopDetector", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("meldet erst, wenn der Text 700 ms unverändert ein Stopp-Wort ist", () => {
    const onStop = vi.fn();
    const d = createStopDetector(onStop);
    d.text("Stopp");
    vi.advanceTimersByTime(699);
    expect(onStop).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(onStop).toHaveBeenLastCalledWith("hard");
    d.text("Okay, danke");
    vi.advanceTimersByTime(700);
    expect(onStop).toHaveBeenLastCalledWith("polite");
  });

  it("meldet nicht, wenn der Satz weitergeht oder abgebrochen wird", () => {
    const onStop = vi.fn();
    const d = createStopDetector(onStop);
    d.text("Stopp");
    vi.advanceTimersByTime(300);
    d.text("Stopp die Musik");
    vi.advanceTimersByTime(2000);
    d.text("Danke");
    d.cancel();
    vi.advanceTimersByTime(2000);
    expect(onStop).not.toHaveBeenCalled();
  });

  it("hartes Stopp-Wort als eigener Satz mitten im Gerede: sofort, sobald der nächste Satz beginnt", () => {
    const onStop = vi.fn();
    const d = createStopDetector(onStop);
    d.text("der schiebt das dann. Stopp");
    vi.advanceTimersByTime(300);
    d.text("der schiebt das dann. Stopp. Ich habe ihm dann gesagt");
    expect(onStop).toHaveBeenCalledExactlyOnceWith("hard");
  });

  it("hartes Stopp-Wort als letzter Satz: nach 700 ms ohne Fortsetzung", () => {
    const onStop = vi.fn();
    const d = createStopDetector(onStop);
    d.text("aber zeig mal... Danke, beende");
    vi.advanceTimersByTime(700);
    expect(onStop).toHaveBeenCalledExactlyOnceWith("hard");
  });

  it("Äußerung endete mit hartem Stopp-Satz, die nächste beginnt mit Satzzeichen: Stopp", () => {
    const onStop = vi.fn();
    const d = createStopDetector(onStop);
    d.text("der schiebt das dann. Stopp");
    d.end("der schiebt das dann. Stopp");
    vi.advanceTimersByTime(200);
    d.text(". Ich habe ihm dann gesagt");
    expect(onStop).toHaveBeenCalledExactlyOnceWith("hard");
  });

  it("kein Stopp: Satz geht weiter, höfliches Wort mitten im Gerede, neue Äußerung ohne Satzzeichen", () => {
    const onStop = vi.fn();
    const d = createStopDetector(onStop);
    d.text("Das war gut. Stopp");
    d.text("Das war gut. Stopp die Musik");
    vi.advanceTimersByTime(2000);
    d.text("Danke. Und wie wird das Wetter");
    vi.advanceTimersByTime(2000);
    d.text("Mach weiter. Stopp");
    d.end("Mach weiter. Stopp");
    d.text("die Musik");
    vi.advanceTimersByTime(2000);
    expect(onStop).not.toHaveBeenCalled();
  });
});
