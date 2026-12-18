import type { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  acceptLeadProfile,
  profileReady,
  unknownProducts,
} from "../src/modules/lead-profile/service";
import {
  DEMO_PASSWORD,
  DEMO_PLATFORM_ADMIN,
  platformAdminEmailArg,
  seedsDemoPlatformAdmin,
  seedAccounts,
  seedCompetitors,
  seedContractTemplates,
  seedLeadProfile,
  seedLeads,
  seedPlaybook,
  seedSuggestedLeads,
  seedProducts,
  seedRecommendationRules,
  seedTasks,
  seedTeams,
  seedUsers,
} from "./seed-data";
import { defaultRuleInputs } from "../src/modules/intelligence/rules/service";
import { DEFAULT_SECTOR_KEYS } from "../src/modules/sectors/types";

// E0-10: seed v0 = users, products, 5 accounts (docs/05-qa/03-demo-data-seed-spec.md).

// E12-14: who runs the platform straight after a seed, and how the first one is named on prod.
describe("platform admin", () => {
  it("is the demo admin on local, dev and stage, and nobody on prod", () => {
    expect(DEMO_PLATFORM_ADMIN).toBe("admin@compass.zm");
    expect(seedUsers().map((u) => u.email)).toContain(DEMO_PLATFORM_ADMIN);
    for (const env of ["local", "dev", "stage", undefined]) {
      expect(seedsDemoPlatformAdmin(env)).toBe(true);
    }
    expect(seedsDemoPlatformAdmin("prod")).toBe(false);
  });

  it("reads the email from --platform-admin, in either spelling", () => {
    const node = ["node", "prisma/seed.ts"];
    expect(platformAdminEmailArg(node)).toBeNull();
    expect(platformAdminEmailArg([...node, "--reset", "--minimal"])).toBeNull();
    expect(platformAdminEmailArg([...node, "--platform-admin=Owner@Ballo.zm"])).toBe(
      "owner@ballo.zm",
    );
    expect(platformAdminEmailArg([...node, "--platform-admin", "owner@ballo.zm"])).toBe(
      "owner@ballo.zm",
    );
  });

  it("refuses the flag without a usable email, so a typo never seeds instead", () => {
    const node = ["node", "prisma/seed.ts"];
    for (const args of [
      ["--platform-admin"],
      ["--platform-admin="],
      ["--platform-admin=owner"],
      ["--platform-admin", "--reset"],
    ]) {
      expect(() => platformAdminEmailArg([...node, ...args])).toThrow(/--platform-admin=<email>/);
    }
  });
});

describe("seed users", () => {
  const users = seedUsers();

  it("are the 9 demo users from the seed spec", () => {
    expect(users).toHaveLength(9);
    const byRole = (role: Role) => users.filter((user) => user.role === role).length;
    expect(byRole("ADMIN")).toBe(1);
    expect(byRole("MANAGER")).toBe(2);
    expect(byRole("REP")).toBe(4);
    expect(byRole("MARKETING")).toBe(1);
    expect(byRole("LEGAL")).toBe(1);
  });

  it("include the admin the e2e tests sign in as", () => {
    expect(users).toContainEqual(
      expect.objectContaining({ email: "admin@compass.zm", role: "ADMIN" }),
    );
    expect(DEMO_PASSWORD).toBe("Compass!2026");
  });

  it("have unique, lower-case emails and a name", () => {
    const emails = users.map((user) => user.email);
    expect(new Set(emails).size).toBe(emails.length);
    for (const user of users) {
      expect(user.email).toBe(user.email.toLowerCase());
      expect(user.name.length).toBeGreaterThan(0);
    }
  });
});

describe("seed teams (rep row filter, E0-05)", () => {
  it("put the 4 reps in two teams of two, and nobody else in a team", () => {
    const users = seedUsers();
    const teams = new Map<string, number>();
    for (const user of users) {
      if (user.role === "REP") {
        expect(user.teamId).toBeTruthy();
        teams.set(user.teamId as string, (teams.get(user.teamId as string) ?? 0) + 1);
      } else {
        expect(user.teamId).toBeNull();
      }
    }
    expect([...teams.values()]).toEqual([2, 2]);
  });

  it("name teams from the team tree, nested under one top team (E18-02)", () => {
    const tree = seedTeams();
    const names = new Set(tree.map((t) => t.name));
    for (const user of seedUsers()) if (user.teamId) expect(names.has(user.teamId)).toBe(true);
    expect(tree.filter((t) => !t.parent).map((t) => t.name)).toEqual(["Sales Zambia"]);
    for (const t of tree) if (t.parent) expect(names.has(t.parent)).toBe(true);
  });

  it("give one team a manager, a MANAGER, and leave Chanda unbounded", () => {
    const managers = seedTeams().flatMap((t) => (t.managerEmail ? [t.managerEmail] : []));
    expect(managers).toEqual(["mwaba@compass.zm"]);
    const role = seedUsers().find((u) => u.email === "mwaba@compass.zm")?.role;
    expect(role).toBe("MANAGER");
  });
});

describe("seed products", () => {
  const products = seedProducts();

  it("load the catalogue with unique codes and whole-ngwee prices", () => {
    expect(products.length).toBeGreaterThan(0);
    expect(new Set(products.map((product) => product.code)).size).toBe(products.length);
    for (const product of products) expect(Number.isInteger(product.listPrice)).toBe(true);
  });
});

// E12-20: the demo organisation keeps the spec's six rules, each naming its own products.
describe("seed recommendation rules", () => {
  it("are the engine's default set for the seeded catalogue and sectors", () => {
    const expected = defaultRuleInputs(seedProducts(), DEFAULT_SECTOR_KEYS).map(
      ({ number, input: { enabled: _on, ...rule } }) => ({ number, ...rule }),
    );
    expect(seedRecommendationRules()).toEqual(expected);
    expect(expected.map((r) => r.number)).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe("seed accounts", () => {
  const accounts = seedAccounts();
  const codes = new Set(seedProducts().map((product) => product.code));
  const reps = new Set(
    seedUsers()
      .filter((u) => u.role === "REP")
      .map((u) => u.email),
  );

  it("are 5 accounts with unique names", () => {
    expect(accounts).toHaveLength(5);
    expect(new Set(accounts.map((account) => account.name)).size).toBe(5);
  });

  it("are owned by sales reps", () => {
    for (const account of accounts) expect(reps.has(account.ownerEmail)).toBe(true);
  });

  it("only subscribe to products in the catalogue", () => {
    for (const account of accounts) {
      for (const code of account.subscriptions) expect(codes.has(code)).toBe(true);
    }
    // A prospect may have none, but the seed as a whole must have some.
    expect(accounts.flatMap((account) => account.subscriptions).length).toBeGreaterThan(0);
  });

  it("use fictional names only (no real organisations)", () => {
    const names = accounts.map((account) => account.name).join(" ");
    expect(names).not.toMatch(/Ministry|UNZA|ZESCO|Levy Mwanawasa|\bUN\b|ZRA|City Council/);
  });
});

describe("seed contract templates (E7-01)", () => {
  const templates = seedContractTemplates();
  const fields = (body: string) => [...body.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]);

  it("are exactly the MSA, SLA and Order Form", () => {
    expect(templates.map((t) => t.name)).toEqual([
      "Master Services Agreement",
      "Service Level Agreement",
      "Order Form",
    ]);
  });

  it("have markdown bodies with merge fields, including the contract's value and dates", () => {
    for (const t of templates) {
      expect(t.body.startsWith("# ")).toBe(true);
      expect(fields(t.body)).toEqual(
        expect.arrayContaining(["accountName", "annualValue", "startDate", "endDate"]),
      );
    }
  });
});

describe("seed leads (demo Leads page)", () => {
  const leads = seedLeads();
  const userEmails = new Set(seedUsers().map((u) => u.email));
  const accountNames = new Set(seedAccounts().map((a) => a.name));

  it("give the Leads page a realistic open pipeline", () => {
    expect(leads.length).toBeGreaterThanOrEqual(10);
    expect(new Set(leads.map((l) => l.status)).size).toBeGreaterThanOrEqual(3);
    expect(leads.some((l) => l.ownerEmail === null)).toBe(true);
    expect(leads.every((l) => l.status !== "CONVERTED")).toBe(true);
  });

  it("are idempotent: unique refs, unique companies, owners are demo users", () => {
    expect(new Set(leads.map((l) => l.channelRef)).size).toBe(leads.length);
    expect(new Set(leads.map((l) => l.company)).size).toBe(leads.length);
    for (const l of leads) {
      if (l.ownerEmail) expect(userEmails.has(l.ownerEmail)).toBe(true);
      expect(accountNames.has(l.company)).toBe(false);
    }
  });
});

describe("seed competitors (E15-07)", () => {
  it("are fictional, uniquely named, with every battlecard section written", () => {
    const rivals = seedCompetitors();
    expect(rivals.length).toBeGreaterThanOrEqual(3);
    expect(new Set(rivals.map((r) => r.name)).size).toBe(rivals.length);
    for (const r of rivals) {
      for (const text of [r.strengths, r.weaknesses, r.positioning, r.questions]) {
        expect(text.trim().length).toBeGreaterThan(0);
      }
    }
  });
});

describe("seed playbook (E15-08)", () => {
  it("covers only seeded products, at open stages, with questions and answers written", () => {
    const codes = new Set(seedProducts().map((p) => p.code));
    const { guides, objections } = seedPlaybook();
    expect(guides.length).toBeGreaterThan(0);
    for (const g of guides) {
      expect(codes.has(g.productCode)).toBe(true);
      expect(["QUALIFY", "DISCOVER", "PROPOSE", "NEGOTIATE"]).toContain(g.stageKey);
      expect(g.questions.length).toBeGreaterThan(0);
    }
    expect(new Set(guides.map((g) => `${g.productCode}:${g.stageKey}`)).size).toBe(guides.length);
    for (const o of objections) {
      if (o.productCode) expect(codes.has(o.productCode)).toBe(true);
      expect(o.text.trim()).not.toBe("");
      expect(o.answer.trim()).not.toBe("");
    }
  });
});

// E13-45: the demo organisation's lead profile passes the rules a person's entries must pass,
// names only products from its own catalogue, and is ready for the lead sources.
describe("seedLeadProfile", () => {
  it("passes the lead profile schema and names only seeded products", () => {
    const seeded = seedLeadProfile();
    const check = acceptLeadProfile(seeded);
    expect(check.ok).toBe(true);
    expect(
      unknownProducts(
        seeded.products,
        seedProducts().map((p) => p.code),
      ),
    ).toEqual([]);
    expect(profileReady(seeded)).toBe(true);
    expect(seeded.towns).toEqual(expect.arrayContaining(["Lusaka", "Ndola", "Kitwe"]));
    expect(seeded.keywords).toEqual(expect.arrayContaining(["fibre", "towers", "data centre"]));
  });
});

// E13-08: the review queue has suggestions to show in a demo.
describe("seed suggested leads (review queue)", () => {
  const suggested = seedSuggestedLeads();
  const companies = new Set([
    ...seedLeads().map((l) => l.company),
    ...seedAccounts().map((a) => a.name),
  ]);

  it("come from at least six sources, with some already rejected with a reason", () => {
    const waiting = suggested.filter((l) => l.status === "SUGGESTED");
    expect(new Set(waiting.map((l) => l.sourceKey)).size).toBeGreaterThanOrEqual(6);
    const rejected = suggested.filter((l) => l.status === "REJECTED");
    expect(rejected.length).toBeGreaterThanOrEqual(2);
    expect(rejected.every((l) => !!l.rejectedReason)).toBe(true);
  });

  it("each carry evidence with a quote, and confidence and fit within 0 to 100", () => {
    for (const l of suggested) {
      expect(l.evidence.length).toBeGreaterThan(0);
      for (const e of l.evidence) expect(e.snippet.length).toBeLessThanOrEqual(500);
      expect(l.confidence).toBeGreaterThanOrEqual(0);
      expect(l.confidence).toBeLessThanOrEqual(100);
      expect(l.fitScore).toBeLessThanOrEqual(100);
    }
  });

  it("are unique and new: no clash with the demo leads or accounts", () => {
    expect(new Set(suggested.map((l) => l.channelRef)).size).toBe(suggested.length);
    expect(new Set(suggested.map((l) => l.company)).size).toBe(suggested.length);
    for (const l of suggested) expect(companies.has(l.company)).toBe(false);
  });

  it("name no real organisation and never Infratel", () => {
    expect(JSON.stringify(suggested)).not.toMatch(/infratel/i);
  });
});

describe("seed tasks (the Tasks page)", () => {
  const tasks = seedTasks();
  const admin = tasks.filter((t) => t.ownerEmail === "admin@compass.zm");

  it("give the demo admin a full day: overdue, today, tomorrow, later and done", () => {
    expect(admin.some((t) => !t.done && t.day < 0)).toBe(true);
    expect(admin.filter((t) => !t.done && t.day === 0).length).toBeGreaterThanOrEqual(3);
    expect(admin.some((t) => !t.done && t.day === 1)).toBe(true);
    expect(admin.some((t) => !t.done && t.day >= 7)).toBe(true);
    expect(admin.filter((t) => t.done).length).toBeGreaterThanOrEqual(2);
    for (const t of tasks.filter((x) => x.done)) {
      expect(t.done!.day).toBeLessThanOrEqual(0);
    }
  });

  it("give the team tasks too, so Everyone's tasks has people in it", () => {
    expect(new Set(tasks.map((t) => t.ownerEmail)).size).toBeGreaterThanOrEqual(4);
  });

  it("are idempotent: unique keys, owned by demo users, short ids", () => {
    const emails = new Set(seedUsers().map((u) => u.email));
    expect(new Set(tasks.map((t) => t.key)).size).toBe(tasks.length);
    for (const t of tasks) {
      expect(emails.has(t.ownerEmail)).toBe(true);
      expect(`seed_task_${t.key}`.length).toBeLessThanOrEqual(40);
      expect(t.time).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/);
    }
  });

  it("cover every kind, and tasks a rule and a sequence added", () => {
    expect(new Set(tasks.map((t) => t.kind))).toEqual(
      new Set(["CALL", "EMAIL", "MESSAGE", "MEETING", "TODO"]),
    );
    const byRule = tasks.filter((t) => t.source === "AUTOMATION");
    expect(byRule.length).toBeGreaterThan(0);
    // The automation engine starts its note with the rule's name; the page reads it from there.
    for (const t of byRule) expect(t.note).toMatch(/^Added by the rule "[^"]+"\./);
    expect(tasks.some((t) => t.source === "SEQUENCE")).toBe(true);
  });

  it("are written as people type them, and a meeting carries its video call link", () => {
    for (const t of tasks) {
      expect(t.title).toBe(t.title.trim());
      expect(t.title).not.toMatch(/^[-*\u2022]/);
    }
    expect(tasks.some((t) => t.kind === "MEETING" && /https:\/\//.test(t.note ?? ""))).toBe(true);
  });
});
