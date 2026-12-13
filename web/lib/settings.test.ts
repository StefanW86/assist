import { describe, expect, it } from "vitest";
import { favoritesSummary } from "./settings";

describe("favoritesSummary", () => {
  it("zählt die Favoriten", () => {
    expect(favoritesSummary(0)).toBe("Keine Favoriten");
    expect(favoritesSummary(1)).toBe("1 Favorit");
    expect(favoritesSummary(5)).toBe("5 Favoriten");
  });
});
