import { describe, expect, it } from "vitest";

import { primaryNav } from "@/lib/site";

import { matchTab, tabsFor } from "./section-tabs";

const at = (url: string) => {
  const u = new URL(url, "http://x");
  const m = matchTab(u.pathname, u.searchParams);
  return m && `${m.item.title}/${m.tab?.title ?? "-"}`;
};

describe("matchTab", () => {
  it("puts each merged page under its menu item and tab", () => {
    expect(at("/dashboard")).toBe("Dashboard/Executive");
    expect(at("/dashboard/sales")).toBe("Dashboard/Sales");
    expect(at("/forecast")).toBe("Dashboard/Forecast");
    expect(at("/intelligence")).toBe("Dashboard/Insights");
    expect(at("/pipeline")).toBe("Pipeline/All opportunities");
    expect(at("/pipeline/kit?section=playbook")).toBe("Pipeline/Kit library");
    expect(at("/leads?open=new")).toBe("Leads/-");
    expect(at("/accounts")).toBe("Accounts/All accounts");
    expect(at("/accounts?tab=abm&q=x")).toBe("Accounts/Key accounts");
    expect(at("/contracts")).toBe("Contracts/All contracts");
    expect(at("/contracts/templates")).toBe("Contracts/Templates");
    expect(at("/products")).toBe("Accounts/Products");
  });

  it("keeps a deeper page on its tab", () => {
    expect(at("/forecast/vsi/mining")).toBe("Dashboard/Forecast");
    expect(at("/pipeline/focus")).toBe("Pipeline/All opportunities");
    expect(at("/pipeline/kit")).toBe("Pipeline/Kit library");
    expect(at("/contracts/renewals")).toBe("Contracts/Renewals");
  });

  it("matches items without tabs, and nothing else", () => {
    expect(at("/engagement")).toBe("Communications/Engagement");
    expect(at("/messages")).toBe("Communications/Messages");
    expect(at("/templates")).toBe("Communications/Templates");
    expect(at("/campaigns")).toBe("Communications/Campaigns");
    expect(at("/settings/users")).toBe("Settings/-");
    expect(at("/kit")).toBeNull();
    expect(at("/leadsx")).toBeNull();
  });
});

describe("the menu", () => {
  it("has eight items, the rest as tabs", () => {
    expect(primaryNav.map((i) => i.title)).toEqual([
      "Dashboard",
      "Pipeline",
      "Leads",
      "Accounts",
      "Contracts",
      "Payments",
      "Communications",
      "Settings",
    ]);
  });
});

describe("tabsFor", () => {
  const dashboard = primaryNav.find((i) => i.href === "/dashboard")!;
  const accounts = primaryNav.find((i) => i.href === "/accounts")!;

  it("hides the Executive tab from reps and Key accounts from roles without ABM", () => {
    expect(tabsFor(dashboard, "REP").map((t) => t.title)).toEqual([
      "Sales",
      "Forecast",
      "Insights",
    ]);
    expect(tabsFor(accounts, "REP").map((t) => t.title)).toEqual(["All accounts", "Products"]);
  });

  it("shows the Kit library to the roles that keep the kit", () => {
    const pipeline = primaryNav.find((i) => i.href === "/pipeline")!;
    for (const role of ["ADMIN", "MANAGER", "MARKETING"] as const) {
      expect(tabsFor(pipeline, role).map((t) => t.title)).toEqual([
        "All opportunities",
        "Kit library",
      ]);
    }
    for (const role of ["REP", "LEGAL", "READONLY"] as const) {
      expect(tabsFor(pipeline, role).map((t) => t.title)).toEqual(["All opportunities"]);
    }
  });

  it("shows contract templates to admins only", () => {
    const contracts = primaryNav.find((i) => i.href === "/contracts")!;
    expect(tabsFor(contracts, "MANAGER").map((t) => t.title)).toEqual([
      "All contracts",
      "Renewals",
    ]);
    expect(tabsFor(contracts, "ADMIN").map((t) => t.title)).toEqual([
      "All contracts",
      "Renewals",
      "Templates",
    ]);
  });

  it("shows managers every tab", () => {
    expect(tabsFor(dashboard, "MANAGER").map((t) => t.title)).toEqual([
      "Executive",
      "Sales",
      "Team",
      "Forecast",
      "Insights",
    ]);
    expect(tabsFor(accounts, "MANAGER").map((t) => t.title)).toEqual([
      "All accounts",
      "Key accounts",
      "Products",
    ]);
  });
});
