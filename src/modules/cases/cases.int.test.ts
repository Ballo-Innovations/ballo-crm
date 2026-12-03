import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { POST as casesPost } from "@/app/api/v1/cases/route";
import { hashApiKey } from "@/lib/api-key";
import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { listRenewals } from "@/modules/contracts/queries";
import { listRecommendations } from "@/modules/intelligence/queries";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { createCase, createCaseFromApi, moveCase, updateCase } from "./mutations";
import { listCases, openCaseCounts } from "./queries";

// E19-05 against a real database: logging and moving cases, who may, the help desk API with
// its retry, the hold on recommendations, the insight for the owner, and renewals.
const TAG = `cs${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const KEY = `ballo_${TAG}_secretkeyvalue0123456789`;
let org: TestOrg;
let rep: SessionUser;
let otherRep: SessionUser;
let manager: SessionUser;
let readonly: SessionUser;
let accountId: string;
let farAccountId: string;
let contactId: string;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

const post = (body: unknown, key: string | null = KEY) =>
  casesPost(
    new Request("http://localhost/api/v1/cases", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(key ? { authorization: `Bearer ${key}` } : {}),
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

beforeAll(async () => {
  org = await createTestOrg(TAG);
  rep = await org.user("rep", "REP", `${TAG}-a`);
  otherRep = await org.user("far", "REP", `${TAG}-b`);
  manager = await org.user("mgr", "MANAGER");
  readonly = await org.user("ro", "READONLY");
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  farAccountId = (
    await org.db.account.create({
      data: { name: `${TAG} Ndola Mines`, sector: "MINING", ownerId: otherRep.id },
    })
  ).id;
  contactId = (
    await org.db.contact.create({
      data: { accountId, firstName: "Ruth", lastName: "Phiri", email: "ruth@kafue.test" },
    })
  ).id;
  await org.db.apiKey.create({
    data: { userId: manager.id, name: "Help desk", hash: hashApiKey(KEY) },
  });
});

afterAll(() => org.remove());

describe("logging and moving a case", () => {
  it("a rep logs a case on their account; it is audited and they own it", async () => {
    const c = await createCase(rep, accountId, {
      subject: "Link down at head office",
      severity: "LOW",
      contactId,
      body: "Since 08:00",
    });
    expect(c).toMatchObject({ status: "OPEN", severity: "LOW", ownerId: rep.id, source: "manual" });
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "SupportCase", entityId: c.id },
    });
    expect(audit).toMatchObject({ action: "CREATE", actorId: rep.id });
    const view = await listCases(rep, accountId);
    expect(view?.rows[0]).toMatchObject({
      subject: "Link down at head office",
      contactName: "Ruth Phiri",
    });
    expect(view?.canEdit).toBe(true);
  });

  it("moves Open, Pending, Resolved and back; a move that goes nowhere is refused", async () => {
    const c = await createCase(rep, accountId, { subject: "Slow DNS", severity: "MEDIUM" });
    await moveCase(rep, c.id, { status: "PENDING" });
    const done = await moveCase(
      rep,
      c.id,
      { status: "RESOLVED" },
      new Date("2026-12-03T10:00:00Z"),
    );
    expect(done.resolvedAt?.toISOString()).toBe("2026-12-03T10:00:00.000Z");
    expect((await caught(moveCase(rep, c.id, { status: "PENDING" }))).code).toBe("CONFLICT");
    const back = await moveCase(rep, c.id, { status: "OPEN" });
    expect(back.resolvedAt).toBeNull();
    const audits = await org.db.auditLog.count({
      where: { entity: "SupportCase", entityId: c.id, action: "UPDATE" },
    });
    expect(audits).toBe(3);
  });

  it("checks the contact and owner, and edits are audited", async () => {
    const c = await createCase(rep, accountId, { subject: "Wrong bill", severity: "LOW" });
    const farContact = await org.db.contact.create({
      data: { accountId: farAccountId, firstName: "A", lastName: "B" },
    });
    expect(
      (
        await caught(
          updateCase(rep, c.id, {
            subject: "Wrong bill",
            severity: "LOW",
            contactId: farContact.id,
          }),
        )
      ).fields?.contactId,
    ).toBe("Pick someone at this account.");
    expect(
      (
        await caught(
          updateCase(rep, c.id, { subject: "Wrong bill", severity: "LOW", ownerId: "nobody" }),
        )
      ).fields?.ownerId,
    ).toBe("Pick an owner from the list.");
    const u = await updateCase(rep, c.id, {
      subject: "Wrong bill in November",
      severity: "MEDIUM",
      ownerId: manager.id,
    });
    expect(u).toMatchObject({ subject: "Wrong bill in November", ownerId: manager.id });
  });

  it("read-only users only read; a rep outside the team cannot see the account's cases", async () => {
    expect(
      (await caught(createCase(readonly, accountId, { subject: "x", severity: "LOW" }))).code,
    ).toBe("FORBIDDEN");
    expect((await listCases(readonly, accountId))?.canEdit).toBe(false);
    expect(await listCases(otherRep, accountId)).toBeNull();
    expect(
      (await caught(createCase(otherRep, accountId, { subject: "x", severity: "LOW" }))).code,
    ).toBe("NOT_FOUND");
    const [mine] = (await listCases(rep, accountId))!.rows;
    expect((await caught(moveCase(otherRep, mine!.id, { status: "RESOLVED" }))).code).toBe(
      "NOT_FOUND",
    );
  });
});

describe("a High or Critical case holds upsell and tells the owner", () => {
  it("shows Hold: open case on the recommendations, raises an insight, and lifts when resolved", async () => {
    const c = await createCase(rep, accountId, { subject: "Site offline", severity: "CRITICAL" });
    const cards = await listRecommendations(rep, accountId);
    for (const card of cards ?? []) {
      expect(card.hold).toMatchObject({ label: "Hold: open case", caseId: c.id });
    }
    const insight = await org.db.insight.findFirst({ where: { type: "OPEN_CASE", accountId } });
    expect(insight).toMatchObject({
      severity: "WARNING",
      linkHref: `/accounts?open=${accountId}&section=cases`,
    });
    const note = await org.db.notification.findFirst({
      where: { userId: rep.id, title: insight!.title },
    });
    expect(note).not.toBeNull();
    expect(await openCaseCounts(org.db, accountId)).toEqual(
      expect.arrayContaining([{ severity: "CRITICAL", count: 1 }]),
    );

    await moveCase(rep, c.id, { status: "RESOLVED" });
    for (const card of (await listRecommendations(rep, accountId)) ?? [])
      expect(card.hold).toBeNull();
    expect(await org.db.insight.count({ where: { type: "OPEN_CASE", accountId } })).toBe(0);
  });

  it("renewals within 90 days list the account's open cases", async () => {
    const tpl = await org.db.contractTemplate.create({ data: { name: `${TAG} MSA`, body: "x" } });
    await org.db.contract.create({
      data: {
        accountId,
        templateId: tpl.id,
        title: `${TAG} Renewal`,
        status: "ACTIVE",
        annualValue: 1,
        startDate: new Date(Date.now() - 300 * 86_400_000),
        endDate: new Date(Date.now() + 40 * 86_400_000),
        mergeData: {},
      },
    });
    const row = (await listRenewals(rep)).find((r) => r.title === `${TAG} Renewal`);
    expect(row?.openCases?.map((c) => c.subject)).toEqual(
      expect.arrayContaining(["Link down at head office", "Slow DNS"]),
    );
  });
});

describe("POST /api/v1/cases", () => {
  it("creates a case for a valid key, matches the contact by email, and a retry returns it", async () => {
    const body = {
      accountId,
      subject: "Help desk: VPN drops",
      severity: "HIGH",
      contactEmail: "RUTH@kafue.test",
      source: "deskly",
      externalRef: "T-100",
    };
    const first = await post(body);
    expect(first.status).toBe(201);
    const made = (await first.json()) as { data: { id: string; created: boolean } };
    expect(made.data.created).toBe(true);
    const again = await post(body);
    expect(again.status).toBe(200);
    expect(((await again.json()) as { data: { id: string } }).data.id).toBe(made.data.id);
    const saved = await org.db.supportCase.findUniqueOrThrow({ where: { id: made.data.id } });
    expect(saved).toMatchObject({
      contactId,
      source: "deskly",
      externalRef: "T-100",
      severity: "HIGH",
    });
  });

  it("refuses a bad body, an unknown account, and an unknown key", async () => {
    expect((await post("not json")).status).toBe(400);
    expect((await post({ accountId, subject: "" })).status).toBe(400);
    expect((await post({ accountId: "nope", subject: "x" })).status).toBe(404);
    expect(
      (await post({ accountId, subject: "x" }, `ballo_${TAG}_wrongkey00000000000000`)).status,
    ).toBe(401);
  });

  it("works without an external id (each call is a new case)", async () => {
    const a = await createCaseFromApi(manager, { accountId, subject: "Ping" });
    const b = await createCaseFromApi(manager, { accountId, subject: "Ping" });
    expect(a.case.id).not.toBe(b.case.id);
    expect(a.case).toMatchObject({ source: "api", severity: "MEDIUM" });
  });
});
