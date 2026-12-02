import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { saveStageSettings } from "./mutations";
import { getStageSettings } from "./queries";
import { DEFAULT_STAGE_CONFIG } from "./service";

// E12-18: what the Settings "Pipeline stages" tab reads, and how a refused save names its field.
const TAG = `ss${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const defaults = Object.values(DEFAULT_STAGE_CONFIG);
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

let org: TestOrg;
let admin: SessionUser;
let rep: SessionUser;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP");
}, 120_000);

afterAll(async () => {
  await org?.remove();
}, 120_000);

async function addDeals() {
  const account = await org.db.account.create({
    data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
  });
  const deal = (name: string, stage: "PROPOSE" | "NEGOTIATE" | "CLOSED_WON") =>
    org.db.opportunity.create({
      data: {
        name: `${TAG} ${name}`,
        accountId: account.id,
        ownerId: rep.id,
        amount: 5_000_000,
        stage,
        closeDate: new Date("2027-03-31"),
      },
    });
  await deal("Racks", "PROPOSE");
  await deal("Fibre", "PROPOSE");
  await deal("Voice", "NEGOTIATE");
  await deal("Signed", "CLOSED_WON");
}

describe("getStageSettings", () => {
  it("shows a new organisation the standard stages, marked as not yet changed, with no open deals", async () => {
    const view = await getStageSettings(admin);
    expect(view.stages).toEqual(defaults);
    expect(view.customised).toBe(false);
    expect(view.openDeals).toEqual({ QUALIFY: 0, DISCOVER: 0, PROPOSE: 0, NEGOTIATE: 0 });
    expect(view.openDealTotal).toBe(0);
  });

  it("counts the open deals each stage holds, whoever owns them, and leaves out closed ones", async () => {
    await addDeals();
    const view = await getStageSettings(admin);
    expect(view.openDeals).toEqual({ QUALIFY: 0, DISCOVER: 0, PROPOSE: 2, NEGOTIATE: 1 });
    expect(view.openDealTotal).toBe(3);
  });

  it("shows what the organisation saved, in stage order", async () => {
    await saveStageSettings(
      admin,
      defaults.map((s) =>
        s.stage === "QUALIFY" ? { ...s, name: "New enquiry", probability: 0.05 } : s,
      ),
    );
    const view = await getStageSettings(admin);
    expect(view.customised).toBe(true);
    expect(view.stages.map((s) => s.stage)).toEqual(defaults.map((s) => s.stage));
    expect(view.stages[0]).toEqual({
      stage: "QUALIFY",
      name: "New enquiry",
      probability: 0.05,
      enabled: true,
    });
  });

  it("is for admins only", async () => {
    expect((await caught(getStageSettings(rep))).code).toBe("FORBIDDEN");
  });
});

describe("saveStageSettings, as the settings screen uses it", () => {
  it("refuses a non-admin with FORBIDDEN and saves nothing", async () => {
    const before = await getStageSettings(admin);
    const err = await caught(
      saveStageSettings(
        rep,
        defaults.map((s) => (s.stage === "DISCOVER" ? { ...s, name: "Taken over" } : s)),
      ),
    );
    expect(err.code).toBe("FORBIDDEN");
    expect(await getStageSettings(admin)).toEqual(before);
  });

  it("names the switch of a stage that cannot be switched off because it holds open deals", async () => {
    const settings = defaults.map((s) => (s.stage === "PROPOSE" ? { ...s, enabled: false } : s));
    const err = await caught(saveStageSettings(admin, settings));
    expect(err.code).toBe("CONFLICT");
    expect(err.message).toBe("Propose still has 2 open deals. Move them first.");
    expect(err.fields).toEqual({
      [`${settings.findIndex((s) => s.stage === "PROPOSE")}.enabled`]: err.message,
    });
  });

  it("names the field of a broken rule, and saves nothing", async () => {
    const before = await getStageSettings(admin);
    const settings = defaults.map((s) => (s.stage === "DISCOVER" ? { ...s, name: "propose" } : s));
    const err = await caught(saveStageSettings(admin, settings));
    expect(err.code).toBe("VALIDATION");
    expect(err.fields).toEqual({
      "1.name": "Give each stage a different name.",
      "2.name": "Give each stage a different name.",
    });
    expect(await getStageSettings(admin)).toEqual(before);
  });
});
