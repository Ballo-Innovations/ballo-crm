import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { dashboardKpisFor, getOwnFigures } from "@/modules/dashboards/kpi-settings";
import { getIndustryView } from "@/modules/industry/queries";
import { getStageConfig } from "@/modules/pipeline/queries";
import { listSectorOptions } from "@/modules/sectors/queries";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { chatTurn, finishChat, getChat, type ChatDeps } from "./chat-mutations";
import { acceptSetupReply } from "./service";
import type { Setup } from "./types";

// The setup chat against a real database. Brutus and the web are stubbed: no test calls them.
const TAG = `obc${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const noBrutus: Partial<ChatDeps> = {
  draft: async () => null,
  search: async () => [],
  fetch: async () => ({ ok: false, reason: "NETWORK" }) as never,
};
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

/** A setup as Brutus would send it, through the same check the real reply goes through. */
function brutusReply(change: Record<string, unknown> = {}): Setup {
  const reply = {
    stages: [
      { name: "Application", probability: 20 },
      { name: "Interview", probability: 50 },
      { name: "Offer", probability: 80 },
    ],
    won: "Registered",
    lost: "Withdrew",
    sectors: ["Undergraduate", "Postgraduate"],
    products: [
      { code: "BSCN", name: "BSc Nursing", category: "Degree", pricePerYear: 30000 },
      { code: "DIPA", name: "Diploma in Agriculture", category: "Diploma", pricePerYear: 18000 },
    ],
    kpis: ["stage:Interview", "newLeads", "group:Postgraduate", "offer:BSCN", "stage:Nowhere"],
    profile: {
      serves: "PEOPLE",
      goalUnit: { one: "Enrolment", many: "Enrolments" },
      kind: "University",
      base: "school",
      nouns: {
        account: { one: "Student", many: "Students" },
        lead: { one: "Applicant", many: "Applicants" },
      },
      off: ["quotes", "competitors"],
    },
    ...change,
  };
  const checked = acceptSetupReply(JSON.stringify(reply), "ZMW", "a university");
  if (!checked.ok) throw new Error(checked.reason);
  return JSON.parse(checked.text) as Setup;
}

let uni: TestOrg;
let admin: SessionUser;
let member: SessionUser;
let plain: TestOrg;
let plainAdmin: SessionUser;

beforeAll(async () => {
  uni = await createTestOrg(TAG);
  plain = await createTestOrg(`${TAG}p`);
  // A trial workspace on the Starter plan: Brutus sets it up all the same.
  for (const org of [uni, plain]) {
    await db.organisation.update({
      where: { id: org.id },
      data: { onboardedAt: null, plan: "STARTER" },
    });
  }
  admin = await uni.user("admin", "ADMIN");
  member = await uni.user("rep", "REP");
  plainAdmin = await plain.user("admin", "ADMIN");
}, 60_000);

afterAll(async () => {
  await uni.remove();
  await plain.remove();
}, 60_000);

describe("the setup chat, with Brutus", () => {
  it("is for admins only", async () => {
    expect((await caught(chatTurn(member, { text: "We're a school" }))).code).toBe("FORBIDDEN");
    expect((await caught(getChat(member))).code).toBe("FORBIDDEN");
  });

  it("refuses an empty message", async () => {
    expect((await caught(chatTurn(admin, { text: "   " }, noBrutus))).code).toBe("VALIDATION");
  });

  it("asks for a description in their own words when they pick Something else", async () => {
    let asked = false;
    const s = await chatTurn(
      admin,
      { text: "Something else" },
      { ...noBrutus, draft: async () => ((asked = true), null) },
    );
    expect(asked).toBe(false);
    expect(s.step).toBe(0);
    expect(s.messages.at(-1)?.text).toMatch(/in your own words/);
  });

  it("drafts the whole workspace from the description, in the organisation's words", async () => {
    const prompts: string[] = [];
    const s = await chatTurn(
      admin,
      { text: "We are a university in Kabwe teaching nursing and agriculture" },
      {
        ...noBrutus,
        draft: async (_org, prompt) => (prompts.push(prompt), { setup: brutusReply() }),
      },
    );
    expect(prompts[0]).toContain("We are a university in Kabwe");
    expect(s.step).toBe(2);
    expect(s.stages).toEqual(["Application", "Interview", "Offer"]);
    expect(s.groups).toEqual(["Undergraduate", "Postgraduate"]);
    expect(s.products).toEqual(["BSc Nursing", "Diploma in Agriculture"]);
    expect(s.messages.at(-1)?.text).toContain("a university");
    // A university has students, not the school template's families.
    expect(JSON.stringify(s.messages.at(-1))).toContain("Students");
    expect(JSON.stringify(s.messages.at(-1))).not.toContain("Families");
    const org = await db.organisation.findUnique({ where: { id: uni.id } });
    expect(org?.onboardingStep).toBe("website");
    expect(org?.industry).toContain("university in Kabwe");
    expect((await getChat(admin)).ai).not.toBeNull();
    expect(await uni.db.auditLog.count({ where: { entityId: uni.id } })).toBeGreaterThan(0);
  });

  it("takes a simple command by rule, without asking Brutus", async () => {
    let asked = false;
    const s = await chatTurn(
      admin,
      { text: "rename Interview to Selection day" },
      { ...noBrutus, draft: async () => ((asked = true), null) },
    );
    expect(asked).toBe(false);
    expect(s.stages).toContain("Selection day");
  });

  it("hands a change in the admin's own words to Brutus, with the setup so far", async () => {
    const prompts: string[] = [];
    const s = await chatTurn(
      admin,
      { text: "we also run evening classes for working adults" },
      {
        ...noBrutus,
        draft: async (_org, prompt) => {
          prompts.push(prompt);
          return {
            setup: brutusReply({
              stages: [
                { name: "Application", probability: 20 },
                { name: "Selection day", probability: 50 },
                { name: "Offer", probability: 80 },
              ],
              sectors: ["Undergraduate", "Postgraduate", "Evening students"],
              kpis: ["stage:Selection day", "newLeads", "group:Postgraduate", "offer:BSCN"],
            }),
          };
        },
      },
    );
    expect(prompts[0]).toContain("we also run evening classes");
    expect(prompts[0]).toContain("Selection day");
    expect(s.groups).toContain("Evening students");
    expect(s.messages.at(-1)?.text).toContain("Evening students");
    expect(s.step).toBe(2);
  });

  it("undoes what Brutus changed", async () => {
    const s = await chatTurn(admin, { text: "undo" }, noBrutus);
    expect(s.groups).toEqual(["Undergraduate", "Postgraduate"]);
  });

  it("refuses to finish before the website question is answered", async () => {
    expect((await caught(finishChat(admin))).code).toBe("VALIDATION");
  });

  it("reads the website, searches it for more pages, and lets Brutus correct the setup", async () => {
    const fetched: string[] = [];
    const prompts: string[] = [];
    const page = (url: string, text: string) =>
      ({
        ok: true,
        page: { url, finalUrl: url, kind: "html", title: null, text, contentHash: url },
      }) as never;
    const s = await chatTurn(
      admin,
      { text: "kabweuni.example" },
      {
        fetch: async (_org, url) => {
          fetched.push(url);
          return url.includes("programmes")
            ? page(url, "Programmes: BSc Nursing, Diploma in Agriculture, BEd Primary")
            : page(url, "Kabwe University. Apply now.");
        },
        search: async (_org, host) => [
          { title: "", snippet: "", publishedAt: null, url: `https://${host}/programmes` },
          { title: "", snippet: "", publishedAt: null, url: "https://elsewhere.example/about" },
        ],
        draft: async (_org, prompt) => {
          prompts.push(prompt);
          return {
            setup: brutusReply({
              stages: [
                { name: "Application", probability: 20 },
                { name: "Selection day", probability: 50 },
                { name: "Offer", probability: 80 },
              ],
              products: [
                { code: "BSCN", name: "BSc Nursing", category: "Degree", pricePerYear: 30000 },
                {
                  code: "DIPA",
                  name: "Diploma in Agriculture",
                  category: "Diploma",
                  pricePerYear: 18000,
                },
                { code: "BEDP", name: "BEd Primary", category: "Degree", pricePerYear: 28000 },
              ],
              kpis: ["stage:Selection day", "newLeads", "group:Postgraduate", "offer:BEDP"],
            }),
          };
        },
      },
    );
    expect(fetched).toEqual(["https://kabweuni.example", "https://kabweuni.example/programmes"]);
    expect(prompts[0]).toContain("BEd Primary");
    expect(s.step).toBe(3);
    expect(s.products).toContain("BEd Primary");
    expect(s.messages.at(-1)?.text).toMatch(/^I read kabweuni\.example\./);
  });

  it("Enter saves Brutus's words, stages, groups, offerings and its own dashboard figures", async () => {
    await finishChat(admin);
    const org = await db.organisation.findUnique({ where: { id: uni.id } });
    expect(org?.onboardedAt).not.toBeNull();
    expect(org?.onboardingDraft).toBeNull();
    const view = await getIndustryView(uni.id);
    expect(view.vocabulary.nouns.account.many).toBe("Students");
    expect(view.vocabulary.nouns.lead.many).toBe("Applicants");
    expect(view.disabledFeatures).toEqual(expect.arrayContaining(["quotes", "competitors"]));
    const stages = await getStageConfig(uni.db);
    expect(stages.map((s) => s.name)).toEqual(
      expect.arrayContaining(["Application", "Selection day", "Offer", "Registered"]),
    );
    expect(stages.find((s) => s.name === "Selection day")?.probability).toBe(0.5);
    expect((await listSectorOptions(uni.db)).map((s) => s.name)).toEqual(
      expect.arrayContaining(["Undergraduate", "Postgraduate"]),
    );
    const products = await uni.db.product.findMany();
    expect(products.find((p) => p.code === "BEDP")?.name).toBe("BEd Primary");

    // The dashboard: figures about this organisation's own stage, group and offering.
    const keys = await dashboardKpisFor(uni.id);
    const stageKey = stages.find((s) => s.name === "Selection day")!.stage;
    expect(keys[0]).toBe(`stage:${stageKey}`);
    expect(keys).toContain("newLeads");
    expect(keys).toContain("product:BEDP");
    expect(keys.some((k) => k.startsWith("sector:"))).toBe(true);
    const cards = await getOwnFigures(admin, keys);
    expect(cards.map((c) => c.label)).toEqual(
      expect.arrayContaining(["Admissions at Selection day", "Students in Postgraduate"]),
    );
    expect(cards.every((c) => c.value === 0)).toBe(true);
  });

  it("does not take more turns once the workspace is set up", async () => {
    expect((await caught(chatTurn(admin, { text: "undo" }, noBrutus))).code).toBe("CONFLICT");
  });
});

describe("the setup chat, when Brutus is not there", () => {
  it("falls back to the rules, and still finishes with figures from its own journey", async () => {
    let s = await chatTurn(plainAdmin, { text: "We're a college in Kabwe" }, noBrutus);
    expect(s.pack).toBe("school");
    expect(s.ai).toBeNull();
    expect(s.step).toBe(1);
    s = await chatTurn(plainAdmin, { text: "Primary, Boarding" }, noBrutus);
    s = await chatTurn(plainAdmin, { text: "something Brutus would have to work out" }, noBrutus);
    expect(s.step).toBe(2);
    s = await chatTurn(plainAdmin, { text: "We don't have one" }, noBrutus);
    expect(s.step).toBe(3);
    await finishChat(plainAdmin);
    const keys = await dashboardKpisFor(plain.id);
    expect(keys.filter((k) => k.startsWith("stage:"))).toHaveLength(2);
    expect((await listSectorOptions(plain.db)).map((x) => x.name)).toEqual(
      expect.arrayContaining(["Primary", "Boarding"]),
    );
  });
});
