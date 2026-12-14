import { describe, expect, it } from "vitest";
import { parseHash } from "./route.ts";

describe("parseHash", () => {
  it.each([
    ["#settings", { view: "settings" }],
    ["#settings/geraete", { view: "settings", section: "geraete" }],
    ["#settings/system", { view: "settings", section: "system" }],
    ["#settings/quatsch", { view: "settings" }],
    ["#test", { view: "test" }],
    ["#timer", { view: "timer" }],
    ["#settings/server/12", { view: "server", id: 12 }],
    ["#settings/server/new", { view: "server", id: "new" }],
    ["#foo", { view: "voice" }],
    ["", { view: "voice" }],
    ["#settings/server/abc", { view: "voice" }],
    ["#settings/server/0", { view: "voice" }],
  ])("%s", (hash, expected) => {
    expect(parseHash(hash)).toEqual(expected);
  });
});
