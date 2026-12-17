import { describe, expect, it } from "vitest";

import { primaryNav } from "@/lib/site";

import { localiseNav } from "./nav";
import { DEFAULT_VOCABULARY, resolveVocabulary } from "./service";

const titles = (nav: ReturnType<typeof localiseNav>) => nav.map((i) => i.title);
const tabs = (nav: ReturnType<typeof localiseNav>, href: string) =>
  nav.find((i) => i.href === href)?.tabs?.map((t) => t.title);

describe("localiseNav (E20-04, E20-06)", () => {
  it("leaves the B2B menu exactly as it was", () => {
    expect(localiseNav(primaryNav, DEFAULT_VOCABULARY, [])).toEqual(primaryNav);
  });

  it("names items and tabs in a church's words", () => {
    const nav = localiseNav(primaryNav, resolveVocabulary("church"), []);
    expect(titles(nav)).toEqual([
      "Dashboard",
      "Follow-up",
      "Visitors",
      "Households",
      "Agreements",
      "Payments",
      "Communications",
      "Settings",
    ]);
    expect(tabs(nav, "/accounts")).toEqual(["All households", "Key households", "Ministries"]);
    expect(tabs(nav, "/contracts")).toEqual(["All agreements", "Renewals", "Templates"]);
    expect(tabs(nav, "/engagement")?.[0]).toBe("Touchpoints");
    expect(tabs(nav, "/pipeline")).toEqual(["All journeys", "Kit library"]);
  });

  it("leaves out switched-off features and their tabs", () => {
    const nav = localiseNav(primaryNav, DEFAULT_VOCABULARY, [
      "contracts",
      "forecast",
      "keyAccounts",
    ]);
    expect(titles(nav)).not.toContain("Contracts");
    expect(tabs(nav, "/dashboard")).toEqual(["Executive", "Sales", "Team", "Insights"]);
    expect(tabs(nav, "/accounts")).toEqual(["All accounts", "Products"]);
  });
});
