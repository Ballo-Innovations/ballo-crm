import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { tenantDb } from "@/lib/tenant-db";
import { createRateLimiter } from "@/modules/pipeline/intake/service";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { followUpName } from "./follow-up";
import { savePublicPage, submitPublicPage } from "./mutations";
import { formFollowUp } from "./queries";
import { DEFAULT_FIELDS } from "./types";

// Lead capture: a form's leads to follow up, against a real database, in two organisations.
const TAG = `fu${Date.now().toString(36)}`;
const NOW = new Date("2026-12-07T06:00:00Z");
let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let otherAdmin: SessionUser;
let pageId: string;
const opts = () => ({
  clientKey: "2.2.2.2",
  now: NOW,
  limiter: createRateLimiter({ limit: 50, windowMs: 60_000 }),
});
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const send = (name: string, email: string | null, phone: string | null) =>
  submitPublicPage(
    org.slug,
    "expo-stand",
    {
      answers: {
        name,
        email: email ?? undefined,
        phone: phone ?? undefined,
        company: `${name} Ltd`,
      },
    },
    opts(),
  );

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}b`);
  admin = await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP");
  otherAdmin = await other.user("admin", "ADMIN");
  const page = await savePublicPage(admin, {
    kind: "FORM",
    slug: "expo-stand",
    title: "Expo stand",
    intro: "Tell us what your sites need.",
    fields: [
      { key: "name", label: "Your name", type: "TEXT", required: true },
      { key: "company", label: "Company", type: "TEXT", required: false },
      { key: "email", label: "Email", type: "EMAIL", required: false },
      { key: "phone", label: "Phone", type: "PHONE", required: false },
    ],
    thankYou: "Thanks.",
  });
  pageId = page.id;
  // Another form: its leads are not this form's.
  await savePublicPage(admin, {
    kind: "FORM",
    slug: "other-form",
    title: "Other",
    fields: DEFAULT_FIELDS,
    thankYou: "Thanks.",
  });
  await submitPublicPage(
    org.slug,
    "other-form",
    { answers: { name: "Not Mine", email: "nm@x.zm" } },
    opts(),
  );
});

afterAll(async () => {
  await org.remove();
  await other.remove();
  await db.$disconnect();
});

describe("formFollowUp", () => {
  it("lists the people this form brought in, with how to reach them", async () => {
    expect((await send("Mwaka Banda", "mwaka@kalulu.zm", null)).ok).toBe(true);
    expect((await send("Joseph Tembo", null, "+260 97 412 3301")).ok).toBe(true);
    const f = await formFollowUp(admin, pageId);
    expect(f?.title).toBe("Expo stand");
    expect(f?.intro).toBe("Tell us what your sites need.");
    expect(f?.leads.map((l) => l.name).sort()).toEqual(["Joseph Tembo", "Mwaka Banda"]);
    expect(f?.leads.find((l) => l.name === "Mwaka Banda")).toMatchObject({
      email: "mwaka@kalulu.zm",
      phone: null,
    });
    expect(f?.last).toBeNull();
  });

  it("leaves out people already sent this form's follow-up", async () => {
    const tdb = tenantDb(org.id);
    const lead = await tdb.lead.findFirstOrThrow({ where: { contactName: "Mwaka Banda" } });
    const campaign = await tdb.campaign.create({
      data: {
        name: followUpName("Expo stand"),
        channel: "EMAIL",
        createdById: admin.id,
        audience: "leads",
      },
    });
    await tdb.campaignSend.create({
      data: { campaignId: campaign.id, leadId: lead.id, address: "mwaka@kalulu.zm" },
    });
    const f = await formFollowUp(admin, pageId);
    expect(f?.leads.map((l) => l.name)).toEqual(["Joseph Tembo"]);
    expect(f?.last).toMatchObject({ name: "Follow-up: Expo stand", people: 1 });
  });

  it("is for admins of the form's own organisation only", async () => {
    expect((await caught(formFollowUp(rep, pageId))).code).toBe("FORBIDDEN");
    expect(await formFollowUp(otherAdmin, pageId)).toBeNull();
  });
});
