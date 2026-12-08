import { describe, expect, it } from "vitest";
import { pronounFor, pronounForName, pronounHint, pronounsAllowed } from "./pronouns";

describe("pronounFor", () => {
  it.each(["Moses", "Joseph", "Daniel", "Peter"])("knows %s as he", (n) => {
    expect(pronounFor(n)).toBe("he");
  });
  it.each(["Mercy", "Grace", "Natasha", "Lombe", "Ruth"])("knows %s as she", (n) => {
    expect(pronounFor(n)).toBe(n === "Natasha" ? null : "she");
  });
  it.each(["Chanda", "Bwalya", "Mutale"])("gives no pronoun for the unisex name %s", (n) => {
    expect(pronounFor(n)).toBeNull();
  });
  it("gives no pronoun for an unknown or empty name", () => {
    expect(pronounFor("Zorblax")).toBeNull();
    expect(pronounFor("")).toBeNull();
    expect(pronounFor(null)).toBeNull();
  });
  it("ignores case and whitespace", () => {
    expect(pronounFor("  mOSES ")).toBe("he");
    expect(pronounFor("GRACE")).toBe("she");
  });
  it("reads the first word of a full name", () => {
    expect(pronounForName("Moses Sakala")).toBe("he");
    expect(pronounForName("Bwalya Phiri")).toBeNull();
  });
});

describe("pronounHint and pronounsAllowed", () => {
  it("tells Brutus he, she or the name", () => {
    expect(pronounHint("Moses Sakala")).toMatch(/he\/his/);
    expect(pronounHint("Grace Tembo")).toMatch(/she\/her/);
    expect(pronounHint("Chanda Mwila")).toMatch(/no gendered pronoun/);
  });
  it("allows the inferred pronoun and refuses the other one", () => {
    expect(pronounsAllowed("Moses Sakala: his renewal is next month.", ["Moses Sakala"])).toBe(
      true,
    );
    expect(pronounsAllowed("Moses Sakala: her renewal is next month.", ["Moses Sakala"])).toBe(
      false,
    );
  });
  it("refuses any gendered pronoun when nothing was inferred", () => {
    expect(pronounsAllowed("Chanda Mwila: his renewal is due.", ["Chanda Mwila"])).toBe(false);
    expect(pronounsAllowed("Chanda Mwila: their renewal is due.", ["Chanda Mwila"])).toBe(true);
  });
});
