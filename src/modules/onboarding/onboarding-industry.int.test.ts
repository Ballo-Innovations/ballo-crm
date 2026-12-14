import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import type { Transport } from "@/lib/narrative-client";
import { getIndustryView } from "@/modules/industry/queries";
import { getStageConfig } from "@/modules/pipeline/queries";
import { listSectorOptions } from "@/modules/sectors/queries";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { completeOnboarding, draftSetup } from "./mutations";

// E20-08: a church onboards with Brutus down and gets a church setup, words and features.
const TAG = `obi${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const env = { url: "https://brutus.test", apiKey: "test-key" };
const down: Transport = async () => {
  throw new Error("network down");
};
const deps = { env, transport: down, warn: () => {} };
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

let church: TestOrg;
let shop: TestOrg;
let pastor: SessionUser;
let shopAdmin: SessionUser;

beforeAll(async () => {
  church = await createTestOrg(TAG);
  shop = await createTestOrg(`${TAG}s`);
  await db.organisation.updateMany({
    where: { id: { in: [church.id, shop.id] } },
    data: { onboardedAt: null },
  });
  pastor = await church.user("admin", "ADMIN");
  shopAdmin = await shop.user("admin", "ADMIN");
}, 60_000);

afterAll(async () => {
  await church.remove();
  await shop.remove();
}, 60_000);

describe("onboarding from an industry pack (E20-08)", () => {
  it("suggests the church pack from the description and drafts its template when Brutus is down", async () => {
    const draft = await draftSetup(
      pastor,
      { industry: "A Pentecostal church in Lusaka with a youth ministry and home cells" },
      deps,
    );
    expect(draft.source).toBe("template");
    expect(draft.setup.stages[0]!.name).toBe("First visit");
    expect(draft.setup.sectors).toContain("Youth");
  });

  it("uses the pack the admin picked over the suggestion", async () => {
    const draft = await draftSetup(
      pastor,
      { industry: "A Pentecostal church that also runs a primary school", pack: "school" },
      deps,
    );
    expect(draft.setup.stages[0]!.name).toBe("Enquiry");
  });

  it("finishing saves the pack, its words and switched-off features, and its stages", async () => {
    const draft = await draftSetup(
      pastor,
      { industry: "A Pentecostal church in Lusaka with a youth ministry", pack: "church" },
      deps,
    );
    await completeOnboarding(pastor, { ...draft.setup, pack: "church" });
    const view = await getIndustryView(church.id);
    expect(view.pack).toBe("church");
    expect(view.vocabulary.nouns.lead.many).toBe("Visitors");
    expect(view.disabledFeatures).toContain("contracts");
    expect((await getStageConfig(church.db)).map((s) => s.name)).toContain("Became a member");
    expect((await listSectorOptions(church.db)).map((s) => s.name)).toContain("Youth");
    expect(
      (await db.organisation.findUnique({ where: { id: church.id } }))?.onboardedAt,
    ).not.toBeNull();
  });

  it("refuses an unknown pack and saves nothing", async () => {
    const draft = await draftSetup(
      shopAdmin,
      { industry: "We sell packaged foods to supermarkets and hotels" },
      deps,
    );
    expect(
      (await caught(completeOnboarding(shopAdmin, { ...draft.setup, pack: "pirates" }))).code,
    ).toBe("VALIDATION");
    expect((await getIndustryView(shop.id)).pack).toBe("b2b");
  });

  it("leaves a B2B organisation that finishes without a pack on the B2B words", async () => {
    const draft = await draftSetup(
      shopAdmin,
      { industry: "We install fibre and managed networks for businesses" },
      deps,
    );
    await completeOnboarding(shopAdmin, draft.setup);
    const view = await getIndustryView(shop.id);
    expect(view.pack).toBe("b2b");
    expect(view.disabledFeatures).toEqual([]);
    expect(view.vocabulary.nouns.account.one).toBe("Account");
  });
});
