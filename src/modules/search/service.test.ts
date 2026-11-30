import { describe, expect, it } from "vitest";

import { initialsOf, searchTerm } from "./service";

describe("searchTerm", () => {
  it("trims and squeezes spaces", () => {
    expect(searchTerm("  Zambezi   Bank ")).toBe("Zambezi Bank");
  });
  it("is null under two characters", () => {
    expect(searchTerm(" z ")).toBeNull();
    expect(searchTerm("")).toBeNull();
  });
});

describe("initialsOf", () => {
  it("takes the first letters of the first two words", () => {
    expect(initialsOf("Zambezi Commercial Bank")).toBe("ZC");
    expect(initialsOf("ZedMobile")).toBe("Z");
    expect(initialsOf("- 3")).toBe("?");
  });
});
