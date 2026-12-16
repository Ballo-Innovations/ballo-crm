import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  addToBrandKit,
  bringOver,
  createPlan,
  deletePlan,
  removeFromBrandKit,
  restorePlan,
  saveBrandProfile,
  savePlanItemAsTemplate,
  updatePlan,
} from "./mutations";
import { brandForDrafts, getStudio } from "./queries";
import { snapshotOf } from "./service";
import { EMPTY_BRAND_KIT, type BrandProfile } from "./types";

// Content studio against a real database: the brand kit and the content plans are kept on the
// server for the whole team (no longer in one browser), with the roles each write needs.
const TAG = `st${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let admin: SessionUser;
let manager: SessionUser;
let marketing: SessionUser;
let rep: SessionUser;
let otherRep: SessionUser;
let readonly: SessionUser;

const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const audits = (entityId: string, entity: string) =>
  org.db.auditLog.findMany({ where: { entityId, entity } });

const profile = (over: Partial<BrandProfile> = {}): BrandProfile => ({
  tagline: "Connecting Zambia's businesses",
  value: "Fibre that stays up",
  tones: ["Friendly", "Direct"],
  language: "English",
  avoidWords: ["cheap"],
  customers: "SMEs in Lusaka",
  headingFont: "Urbanist",
  bodyFont: "Inter",
  colours: { primary: "#111111", secondary: "#b7e34c", accent: "#1a73e8", neutral: "#f2f2ee" },
  ...over,
});
const planInput = (over: Record<string, unknown> = {}) => ({
  goal: `${TAG} fibre for traders`,
  startsOn: "2027-01-04",
  days: 14,
  count: 4,
  channels: ["SMS", "EMAIL"],
  ...over,
});

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("adm", "ADMIN");
  manager = await org.user("mgr", "MANAGER");
  marketing = await org.user("mkt", "MARKETING");
  rep = await org.user("rep", "REP");
  otherRep = await org.user("rep2", "REP");
  readonly = await org.user("ro", "READONLY");
});

afterAll(async () => {
  await org.remove();
  await db.$disconnect();
});

describe("the brand kit", () => {
  it("starts empty and unsaved, for anyone who can message customers", async () => {
    const studio = await getStudio(rep);
    expect(studio.kitSaved).toBe(false);
    expect(studio.kit).toEqual(EMPTY_BRAND_KIT);
    expect((await caught(getStudio(readonly))).code).toBe("FORBIDDEN");
  });

  it("is saved for the whole team by admins, managers and marketing, and audited", async () => {
    await saveBrandProfile(marketing, profile());
    const seen = await getStudio(otherRep);
    expect(seen.kitSaved).toBe(true);
    expect(seen.kit).toMatchObject({
      tagline: "Connecting Zambia's businesses",
      tones: ["Friendly", "Direct"],
    });
    expect((await audits(org.id, "BrandKit")).map((a) => a.action)).toContain("UPDATE");
  });

  it("is not changed by a rep or a read-only user", async () => {
    expect((await caught(saveBrandProfile(rep, profile({ tagline: "Mine" })))).code).toBe(
      "FORBIDDEN",
    );
    expect((await caught(saveBrandProfile(readonly, profile()))).code).toBe("FORBIDDEN");
    expect((await getStudio(rep)).kit.tagline).toBe("Connecting Zambia's businesses");
  });

  it("refuses a colour that is not a hex code, naming the field", async () => {
    const err = await caught(
      saveBrandProfile(admin, profile({ colours: { ...profile().colours, primary: "red" } })),
    );
    expect(err.code).toBe("VALIDATION");
    expect(err.fields).toMatchObject({ "colours.primary": "Use a colour like #1a73e8." });
  });

  it("adds and removes products and examples without touching the profile", async () => {
    const product = { id: "pr1", name: "Fibre 100", description: "", price: "K4,500", link: "" };
    await addToBrandKit(admin, { list: "products", item: product });
    await addToBrandKit(manager, {
      list: "good",
      item: { id: "g1", text: "Hi {{contact_first_name}}, 1 Gbps.", why: "Short" },
    });
    await addToBrandKit(admin, {
      list: "products",
      item: { ...product, id: "pr2", name: "Fibre 200" },
    });
    let kit = (await getStudio(rep)).kit;
    expect(kit.products.map((p) => p.id)).toEqual(["pr2", "pr1"]);
    expect(kit.good).toHaveLength(1);
    expect(kit.tagline).toBe("Connecting Zambia's businesses");

    await removeFromBrandKit(admin, { list: "products", id: "pr1" });
    // Undo puts it back where it was.
    await addToBrandKit(admin, { list: "products", item: product, at: 1 });
    kit = (await getStudio(rep)).kit;
    expect(kit.products.map((p) => p.id)).toEqual(["pr2", "pr1"]);
    expect(
      (await caught(addToBrandKit(rep, { list: "bad", item: { id: "b", text: "x", why: "" } })))
        .code,
    ).toBe("FORBIDDEN");
  });

  it("is given to Brutus as facts and words to avoid", async () => {
    const brand = await brandForDrafts(org.id);
    expect(brand.facts).toContain("Tagline: Connecting Zambia's businesses");
    expect(brand.facts).toContain("Product: Fibre 200, K4,500");
    expect(brand.avoid).toEqual(["Never use these words: cheap"]);
  });
});

describe("content plans", () => {
  let planId: string;

  it("are built from the goal and saved for the team, with who made them", async () => {
    const plan = await createPlan(rep, planInput());
    planId = plan.id;
    expect(plan.items.map((i) => [i.sendOn, i.channel])).toEqual([
      ["2027-01-04", "SMS"],
      ["2027-01-08", "EMAIL"],
      ["2027-01-13", "SMS"],
      ["2027-01-17", "EMAIL"],
    ]);
    expect(plan.items[1]!.subject).not.toBe("");
    expect(plan.items[0]!.body).toContain("{{contact_first_name}}");
    const seen = (await getStudio(otherRep)).plans.find((p) => p.id === plan.id);
    expect(seen).toMatchObject({ goal: `${TAG} fibre for traders`, createdById: rep.id });
    expect(seen!.createdBy).toBeTruthy();
    expect((await audits(plan.id, "ContentPlan")).map((a) => a.action)).toEqual(["CREATE"]);
  });

  it("refuses a plan with no goal or no channel", async () => {
    const err = await caught(createPlan(rep, planInput({ goal: " ", channels: [] })));
    expect(err.code).toBe("VALIDATION");
    expect(err.fields).toMatchObject({
      goal: "Say what the campaign is for.",
      channels: "Pick at least one channel.",
    });
  });

  it("are planned again by their maker or a manager, not by another rep", async () => {
    expect((await caught(updatePlan(otherRep, planId, planInput({ count: 2 })))).code).toBe(
      "FORBIDDEN",
    );
    const again = await updatePlan(rep, planId, planInput({ count: 2, channels: ["WHATSAPP"] }));
    expect(again.items.map((i) => i.channel)).toEqual(["WHATSAPP", "WHATSAPP"]);
    expect(again.channels).toEqual(["WHATSAPP"]);
  });

  it("save one message as a template of its channel, linked to it, with a free name", async () => {
    const plan = await createPlan(manager, planInput({ count: 2, channels: ["EMAIL"] }));
    const first = plan.items[0]!;
    const saved = await savePlanItemAsTemplate(manager, first.id);
    expect(saved.template).toMatchObject({
      name: `Teaser: ${TAG} fibre for traders`,
      channel: "EMAIL",
      body: first.body,
      subject: first.subject,
    });
    expect(saved.item.template).toEqual({ id: saved.template.id, name: saved.template.name });
    const twice = await savePlanItemAsTemplate(manager, first.id);
    expect(twice.template.name).toBe(`Teaser: ${TAG} fibre for traders (copy)`);
    expect((await caught(savePlanItemAsTemplate(rep, first.id))).code).toBe("FORBIDDEN");
  });

  it("are deleted by their maker or a manager, and Undo puts them back as they were", async () => {
    expect((await caught(deletePlan(otherRep, planId))).code).toBe("FORBIDDEN");
    const gone = await deletePlan(manager, planId);
    expect((await getStudio(rep)).plans.some((p) => p.id === planId)).toBe(false);
    const back = await restorePlan(rep, snapshotOf(gone));
    expect(back.id).toBe(planId);
    expect(back.items.map((i) => i.id)).toEqual(gone.items.map((i) => i.id));
    expect((await audits(planId, "ContentPlan")).map((a) => a.action)).toContain("DELETE");
  });
});

describe("bringing over what a browser kept", () => {
  const kept = {
    kit: {
      ...EMPTY_BRAND_KIT,
      tagline: "From the browser",
      customers: "Banks",
      products: [{ id: "pr9", name: "Data centre", description: "", price: "", link: "" }],
    },
    plans: [
      {
        goal: `${TAG} kept plan`,
        startsOn: "2026-12-10",
        days: 5,
        channels: ["SMS" as const],
        items: [
          {
            sendOn: "2026-12-10",
            channel: "SMS" as const,
            moment: "Teaser",
            rationale: "Open",
            subject: "",
            body: "Hi {{contact_first_name}}",
          },
        ],
      },
    ],
    templates: [
      { name: `${TAG} Kept hello`, channel: "SMS", subject: "", body: "Hi {{contact_first_name}}" },
      { name: `${TAG} Kept hello`, channel: "SMS", subject: "", body: "Again" },
      { name: `${TAG} Broken`, channel: "SMS", subject: "", body: "Hi {{shoe_size}}" },
    ],
  };

  it("brings a rep's plans, and skips the kit and templates a rep may not change", async () => {
    const res = await bringOver(rep, kept);
    expect(res).toEqual({ kit: false, plans: 1, templates: 0, skipped: 4 });
    expect((await getStudio(rep)).kit.customers).toBe("SMEs in Lusaka");
  });

  it("fills the saved kit's blanks and adds what is new, for an admin", async () => {
    const res = await bringOver(admin, kept);
    expect(res).toMatchObject({ kit: true, plans: 1, templates: 2, skipped: 1 });
    const studio = await getStudio(rep);
    expect(studio.kit.tagline).toBe("Connecting Zambia's businesses");
    expect(studio.kit.products.map((p) => p.id)).toContain("pr9");
    expect(studio.plans.filter((p) => p.goal === `${TAG} kept plan`)).toHaveLength(2);
    const names = await org.db.messageTemplate.findMany({
      where: { name: { startsWith: `${TAG} Kept hello` } },
      select: { name: true },
      orderBy: { name: "asc" },
    });
    expect(names.map((n) => n.name)).toEqual([`${TAG} Kept hello`, `${TAG} Kept hello (copy)`]);
  });
});
