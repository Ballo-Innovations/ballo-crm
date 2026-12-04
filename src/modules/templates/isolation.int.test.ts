import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  addStarterTemplates,
  createTemplate,
  deleteTemplate,
  setTemplateActive,
  updateTemplate,
} from "./mutations";
import { listComposerTemplates, listTemplates, resolveTemplate } from "./queries";

// ADR-005: templates belong to one organisation. A second organisation cannot see, change,
// insert or be matched against the first one's templates or records, even with the same name.
const TAG = `ti${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const NAME = `${TAG} Shared name`;
let a: TestOrg;
let b: TestOrg;
let adminA: SessionUser;
let adminB: SessionUser;
let templateA: string;
let contactA: string;

const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const input = (body: string) => ({ name: NAME, channel: "SMS", subject: "", body, stageKey: "" });

beforeAll(async () => {
  a = await createTestOrg(`${TAG}a`);
  b = await createTestOrg(`${TAG}b`);
  adminA = await a.user("adm", "ADMIN");
  adminB = await b.user("adm", "ADMIN");
  templateA = (await createTemplate(adminA, input("From A to {{company}}"))).id;
  const account = await a.db.account.create({
    data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: adminA.id },
  });
  contactA = (
    await a.db.contact.create({ data: { accountId: account.id, firstName: "Ruth", lastName: "P" } })
  ).id;
});

afterAll(async () => {
  await a.remove();
  await b.remove();
});

describe("templates across organisations", () => {
  it("lists only the caller's own, in settings and in the composer", async () => {
    expect(await listTemplates(adminB)).toEqual([]);
    expect(await listComposerTemplates(adminB, { channel: "SMS" })).toEqual([]);
    expect((await listTemplates(adminA)).map((t) => t.id)).toEqual([templateA]);
  });

  it("lets the same name be used in both, without a clash", async () => {
    const mine = await createTemplate(adminB, input("From B"));
    expect(mine.name).toBe(NAME);
    expect((await listTemplates(adminB)).map((t) => t.body)).toEqual(["From B"]);
    expect((await listTemplates(adminA)).map((t) => t.body)).toEqual(["From A to {{company}}"]);
  });

  it("cannot edit, switch off, delete or insert the other organisation's template", async () => {
    expect((await caught(updateTemplate(adminB, templateA, input("Hijacked")))).code).toBe(
      "NOT_FOUND",
    );
    expect((await caught(setTemplateActive(adminB, templateA, false))).code).toBe("NOT_FOUND");
    expect((await caught(deleteTemplate(adminB, templateA))).code).toBe("NOT_FOUND");
    expect(
      (await caught(resolveTemplate(adminB, templateA, { type: "contact", id: contactA }))).code,
    ).toBe("NOT_FOUND");
    const still = await a.db.messageTemplate.findUniqueOrThrow({ where: { id: templateA } });
    expect(still).toMatchObject({ body: "From A to {{company}}", active: true });
  });

  it("cannot fill its own template from the other organisation's record", async () => {
    const mine = (await listTemplates(adminB))[0]!;
    expect(
      (await caught(resolveTemplate(adminB, mine.id, { type: "contact", id: contactA }))).code,
    ).toBe("NOT_FOUND");
  });

  it("adds starter templates to the caller's organisation only", async () => {
    await addStarterTemplates(adminB);
    expect(await a.db.messageTemplate.count()).toBe(1);
    expect(await b.db.messageTemplate.count()).toBe(10);
  });
});
