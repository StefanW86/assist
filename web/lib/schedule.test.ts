import { describe, expect, it } from "vitest";
import {
  alarmText,
  emptyForm,
  entryToForm,
  formatRemaining,
  formToRequest,
  remainingS,
  serverOffset,
  stateText,
  weekdaysText,
  type Entry,
} from "./schedule.ts";

const base: Entry = {
  id: 1,
  kind: "alarm",
  deviceId: 2,
  deviceName: "Küche",
  name: "",
  durationS: null,
  time: "06:30",
  weekdays: [],
  date: null,
  enabled: true,
  dueAt: null,
  state: "running",
  lastAt: null,
};

describe("formatRemaining", () => {
  it.each([
    [462, "07:42"],
    [4350, "1:12:30"],
    [0, "00:00"],
    [-5, "00:00"],
  ])("%i s", (s, text) => expect(formatRemaining(s)).toBe(text));
});

describe("remainingS", () => {
  it("rechnet mit der Abweichung der Serverzeit", () => {
    const browser = Date.parse("2026-12-13T10:00:10Z");
    const offset = serverOffset("2026-12-13T10:00:00Z", browser); // Server 10 s vor dem Browser
    expect(remainingS("2026-12-13T10:07:42Z", offset, browser)).toBe(462);
    expect(remainingS("2026-12-13T10:07:42Z", offset, browser + 2000)).toBe(
      460,
    );
    expect(remainingS("2026-12-13T09:00:00Z", offset, browser)).toBe(0);
  });
});

describe("weekdaysText", () => {
  it.each([
    [[1, 2, 3, 4, 5], "Mo–Fr"],
    [[6, 7], "Sa, So"],
    [[1, 3], "Mo, Mi"],
    [[1, 2, 3, 4, 5, 6, 7], "Täglich"],
  ])("%j", (days, text) => expect(weekdaysText(days)).toBe(text));
});

describe("alarmText", () => {
  const now = Date.parse("2026-12-13T10:00:00Z"); // So, 13.12. in Berlin
  it("wiederkehrend mit nächstem Termin", () => {
    const e = {
      ...base,
      weekdays: [1, 2, 3, 4, 5],
      dueAt: "2026-12-14T05:30:00Z",
    };
    expect(alarmText(e, now)).toBe("Mo–Fr · nächster: morgen");
    expect(alarmText({ ...e, dueAt: "2026-12-13T17:30:00Z" }, now)).toBe(
      "Mo–Fr · nächster: heute",
    );
    expect(alarmText({ ...e, dueAt: "2026-12-16T05:30:00Z" }, now)).toBe(
      "Mo–Fr · nächster: Mi, 16.12.",
    );
  });
  it("einmalig", () => {
    expect(
      alarmText(
        { ...base, date: "2026-12-19", dueAt: "2026-12-19T05:30:00Z" },
        now,
      ),
    ).toBe("Einmalig · Sa, 19.12.");
  });
  it("ausgeschaltet", () => {
    expect(
      alarmText({ ...base, weekdays: [1, 2, 3, 4, 5], enabled: false }, now),
    ).toBe("Mo–Fr · ausgeschaltet");
  });
});

describe("stateText", () => {
  const now = Date.parse("2026-12-13T10:00:00Z");
  it("rang und missed", () => {
    expect(
      stateText(
        { ...base, state: "rang", lastAt: "2026-12-13T09:58:00Z" },
        now,
      ),
    ).toBe("vor 2 min geklingelt");
    expect(stateText({ ...base, state: "missed" }, now)).toBe(
      "verpasst · Gerät nicht verbunden",
    );
    expect(stateText(base, now)).toBe("");
  });
});

describe("formToRequest", () => {
  const timer = { ...emptyForm("timer", "2"), minutes: "8" };
  it("Timer: leere Felder zählen als 0", () => {
    expect(formToRequest(timer)).toEqual({
      kind: "timer",
      deviceId: 2,
      name: "",
      durationS: 480,
    });
    expect(
      formToRequest({ ...timer, hours: "1", minutes: "", seconds: "5" }),
    ).toMatchObject({ durationS: 3605 });
  });
  it("Wecker wiederkehrend sendet weekdays", () => {
    const f = {
      ...emptyForm("alarm", "2"),
      time: "06:30",
      name: " Arbeit ",
      repeat: "weekly" as const,
      weekdays: [1, 2],
      date: "2026-12-19",
    };
    expect(formToRequest(f)).toEqual({
      kind: "alarm",
      deviceId: 2,
      name: "Arbeit",
      time: "06:30",
      weekdays: [1, 2],
    });
  });
  it("Wecker einmalig sendet date nur, wenn gesetzt", () => {
    const f = {
      ...emptyForm("alarm", "2"),
      time: "06:30",
      repeat: "once" as const,
      weekdays: [1],
    };
    expect(formToRequest(f)).toEqual({
      kind: "alarm",
      deviceId: 2,
      name: "",
      time: "06:30",
    });
    expect(formToRequest({ ...f, date: "2026-12-19" })).toEqual({
      kind: "alarm",
      deviceId: 2,
      name: "",
      time: "06:30",
      date: "2026-12-19",
    });
  });
});

describe("entryToForm", () => {
  it("Timer", () => {
    expect(
      entryToForm({
        ...base,
        kind: "timer",
        time: null,
        durationS: 4350,
        name: "Tee",
      }),
    ).toMatchObject({
      kind: "timer",
      hours: "1",
      minutes: "12",
      seconds: "30",
      name: "Tee",
      deviceId: "2",
    });
  });
  it("Wecker", () => {
    expect(entryToForm({ ...base, weekdays: [1, 3] })).toMatchObject({
      kind: "alarm",
      time: "06:30",
      repeat: "weekly",
      weekdays: [1, 3],
      date: "",
    });
    expect(entryToForm({ ...base, date: "2026-12-19" })).toMatchObject({
      repeat: "once",
      date: "2026-12-19",
    });
  });
});
