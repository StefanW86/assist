import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStopDetector, isStopPhrase } from "./stopWords.ts";

describe("isStopPhrase", () => {
  it.each(["Stopp", "stop!", " Stopp. ", "Danke", "Okay, danke.", "Vielen Dank", "Das war's", "Das wars, danke", "Tschüss!", "Nein, danke", "Abbrechen", "Halt", "Sei still", "Danke, das war alles"])(
    "%s beendet",
    (text) => expect(isStopPhrase(text)).toBe(true),
  );

  it.each(["", "Stopp die Musik", "Ja, danke", "Danke, und wie wird das Wetter?", "Halt das Tor an", "Stoppuhr auf fünf Minuten", "Mach das Licht aus"])("%s beendet nicht", (text) =>
    expect(isStopPhrase(text)).toBe(false),
  );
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
});
