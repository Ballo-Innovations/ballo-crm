import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import type { Transport } from "@/lib/narrative-client";
import { getIndustryView } from "@/modules/industry/queries";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { completeOnboarding, draftSetup } from "./mutations";

// E20-12, E20-13: an establishment no pack covers (a football club) is set up by Brutus: its
// words, kind and switched-off features; the admin's confirmed profile is what is saved. No live
// call: the transport is a fake.
const TAG = `obb${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const env = { url: "https://brutus.test", apiKey: "test-key" };
const reply = {
  stages: [
    { name: "Trial booked", probability: 20 },
    { name: "Trial done", probability: 50 },
    { name: "Kit ordered", probability: 80 },
  ],
  sectors: ["Under 10s", "Under 14s", "Seniors"],
  products: [],
  profile: {
    base: "custom",
    kind: "Football club",
    nouns: {
      account: { one: "Family", many: "Families" },
      lead: { one: "Trialist", many: "Trialists" },
      sector: { one: "Age group", many: "Age groups" },
    },
    off: ["contracts", "quotes", "competitors", "keyAccounts"],
  },
};
const brutus: Transport = async () => ({
  status: 200,
  body: { success: true, data: { text: JSON.stringify(reply) }, metadata: { model: "fake" } },
});
const deps = { env, transport: brutus, warn: () => {} };
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

let club: TestOrg;
let other: TestOrg;
let coach: SessionUser;

beforeAll(async () => {
  club = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}o`);
  await db.organisation.update({ where: { id: club.id }, data: { onboardedAt: null } });
  coach = await club.user("admin", "ADMIN");
}, 60_000);

afterAll(async () => {
  await club.remove();
  await other.remove();
}, 60_000);

describe("Brutus sets up any establishment (E20-12, E20-13)", () => {
  it("drafts the club's words, kind and features", async () => {
    const draft = await draftSetup(
      coach,
      { industry: "A youth football club in Kabwe with teams from under 10s to seniors" },
      deps,
    );
    expect(draft.source).toBe("ai");
    expect(draft.setup.profile?.pack).toBe("custom");
    expect(draft.setup.profile?.vocabulary.kind).toBe("Football club");
    expect(draft.setup.profile?.disabledFeatures).toContain("contracts");
  });

  it("refuses a confirmed profile with a bad word and saves nothing", async () => {
    const draft = await draftSetup(coach, { industry: "A youth football club in Kabwe" }, deps);
    const bad = {
      ...draft.setup,
      profile: { ...draft.setup.profile!, vocabulary: { nouns: { lead: { one: "<b>x</b>" } } } },
    };
    expect((await caught(completeOnboarding(coach, bad))).code).toBe("VALIDATION");
    expect((await getIndustryView(club.id)).pack).toBe("b2b");
  });

  it("saves the profile the admin confirmed, changes included, only for its organisation", async () => {
    const draft = await draftSetup(coach, { industry: "A youth football club in Kabwe" }, deps);
    const profile = draft.setup.profile!;
    await completeOnboarding(coach, {
      ...draft.setup,
      profile: {
        ...profile,
        vocabulary: {
          ...profile.vocabulary,
          nouns: {
            ...profile.vocabulary.nouns,
            deal: { one: "Registration", many: "Registrations" },
          },
        },
        disabledFeatures: ["contracts", "quotes"],
      },
    });
    const view = await getIndustryView(club.id);
    expect(view.pack).toBe("custom");
    expect(view.vocabulary.kind).toBe("Football club");
    expect(view.vocabulary.nouns.lead.many).toBe("Trialists");
    expect(view.vocabulary.nouns.deal.one).toBe("Registration");
    expect(view.vocabulary.nouns.sector.one).toBe("Age group");
    expect(view.disabledFeatures).toEqual(["contracts", "quotes"]);

    const audit = await db.auditLog.findFirst({
      where: { organisationId: club.id, actorId: coach.id, entity: "Organisation" },
      orderBy: { at: "desc" },
    });
    expect(JSON.stringify(audit?.after)).toContain("Trialist");

    const untouched = await getIndustryView(other.id);
    expect(untouched.pack).toBe("b2b");
    expect(untouched.vocabulary.nouns.lead.one).toBe("Lead");
  });
});
