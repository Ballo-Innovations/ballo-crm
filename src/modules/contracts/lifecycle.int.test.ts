import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { getAdapter, type RegistryConfig } from "@/modules/integrations/registry";
import type { HttpClient, OutboundEmail } from "@/modules/integrations/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  createContract,
  createTemplate,
  deleteDraft,
  duplicateContract,
  generateContractPdf,
  renewContract,
  resendSigningLink,
  saveEmailTemplates,
  sendContract,
  sendRenewalEmails,
  sendSigningReminders,
  setTemplateArchived,
  syncContractLifecycle,
  terminateContract,
  updateDraft,
  updateTemplate,
  voidContract,
} from "./mutations";
import { getContract, getSigningView, getTemplate, listContracts, listTemplates } from "./queries";
import type { ObjectStore } from "./storage";

// Contract lifecycle against a real database: draft edits, cancel, resend, terminate, dates,
// renewals, reminders, renewal emails, templates and the BalloAds email settings. Email goes
// through the real registry with faked HTTP; the object store is in memory.

const TAG = `cl${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const DAY = 86_400_000;
let org: TestOrg;
let legal: SessionUser;
let manager: SessionUser;
let admin: SessionUser;
let rep: SessionUser;
let accountId: string;
let templateId: string;

const files = new Map<string, Uint8Array>();
const store: ObjectStore = {
  async put(key, body) {
    files.set(key, body);
  },
  async get(key) {
    const f = files.get(key);
    if (!f) throw new Error("missing");
    return f;
  },
};
const config: RegistryConfig = {
  mode: "mock",
  integrationsUrl: "http://mock-integrations:4100",
  balloads: { appEnv: "local" },
};
const sent: { url: string; body: Record<string, unknown> }[] = [];
const http: HttpClient = async (req) => {
  sent.push({ url: req.url, body: req.body as Record<string, unknown> });
  return { status: 200, body: { messageId: `${TAG}-${sent.length}` } };
};
const email = {
  send: (msg: OutboundEmail) =>
    getAdapter("email", { organisationId: org.id, config, http }).send(msg),
};
const deps = { store, email };

const values = (over: Record<string, string> = {}) => ({
  accountName: `${TAG} Chongwe Farms`,
  annualValue: "120,000",
  startDate: "2027-01-01",
  endDate: "2027-12-31",
  uptime: "99.9%",
  ...over,
});

const err = async (p: Promise<unknown>) =>
  (await p.then(
    () => null,
    (e: unknown) => e,
  )) as AppError | null;

async function draft(over: Record<string, string> = {}) {
  return (await createContract(legal, { templateId, accountId, values: values(over) })).id;
}

async function sentContract(signers = [{ name: "Ruth Phiri", email: "ruth@chongwe.example" }]) {
  const id = await draft();
  await generateContractPdf(legal, id, deps);
  await sendContract(legal, id, { signers }, deps);
  return id;
}

async function signedContract(start: Date, end: Date) {
  const c = await org.db.contract.create({
    data: {
      accountId,
      templateId,
      title: `${TAG} Signed ${start.toISOString()}`,
      status: "SIGNED",
      annualValue: 12_000_000,
      startDate: start,
      endDate: end,
      mergeData: values(),
    },
  });
  return c.id;
}

beforeAll(async () => {
  org = await createTestOrg(TAG);
  legal = await org.user("legal", "LEGAL");
  manager = await org.user("mgr", "MANAGER");
  admin = await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP");
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Chongwe Farms`, sector: "MINING", city: "Chongwe", ownerId: rep.id },
    })
  ).id;
  templateId = (
    await createTemplate(admin, {
      name: `${TAG} SLA`,
      body: "# SLA\n\n{{accountName}}: {{annualValue}} from {{startDate}} to {{endDate}}, uptime {{uptime}}.",
    })
  ).id;
});

afterAll(async () => {
  await org.remove();
});

describe("drafts", () => {
  it("an edit changes the values and dates and drops the PDF so it is made again", async () => {
    const id = await draft();
    await generateContractPdf(legal, id, deps);
    await updateDraft(legal, id, {
      title: "Renamed",
      values: values({ annualValue: "150,000", endDate: "2028-06-30" }),
    });
    const c = await org.db.contract.findUniqueOrThrow({ where: { id } });
    expect(c).toMatchObject({ title: "Renamed", annualValue: 15_000_000, pdfKey: null });
    expect(c.endDate.toISOString().slice(0, 10)).toBe("2028-06-30");
  });

  it("an edit is checked like a new contract", async () => {
    const id = await draft();
    const e = await err(updateDraft(legal, id, { values: values({ endDate: "2026-01-01" }) }));
    expect(e?.code).toBe("VALIDATION");
    expect(e?.fields?.endDate).toBeTruthy();
  });

  it("Legal can reword a draft on the contract: saved on its own copy, flagged and audited", async () => {
    const id = await draft();
    await generateContractPdf(legal, id, deps);
    expect((await getContract(legal, id))!.wordingChanged).toBe(false);
    const body =
      "# SLA\n\n{{accountName}} pays {{annualValue}} from {{startDate}} to {{endDate}}, uptime {{uptime}}.\n\n## Extra clause\n\nSupport is reached through {{supportDesk}}.";
    // A field the new wording adds needs its value like any other.
    const missing = await err(updateDraft(legal, id, { values: values(), body }));
    expect(missing?.code).toBe("VALIDATION");
    expect(missing?.fields?.supportDesk).toBeTruthy();
    await updateDraft(legal, id, { values: values({ supportDesk: "the service desk" }), body });
    const row = await org.db.contract.findUniqueOrThrow({ where: { id } });
    expect(row.body).toBe(body);
    expect(row.pdfKey).toBeNull();
    const c = (await getContract(legal, id))!;
    expect(c.text).toContain("Support is reached through the service desk.");
    expect(c.wordingChanged).toBe(true);
    expect(c.risks.map((r) => r.key)).toContain("wording");
    expect(c.events.map((e) => e.text)).toContain("Wording edited");
    // The template itself is untouched.
    const t = await org.db.contractTemplate.findUniqueOrThrow({ where: { id: templateId } });
    expect(t.body).not.toContain("Extra clause");
    expect(t.version).toBe(1);
  });

  it("a reworded draft must keep the value and dates, and only Legal and admins reword", async () => {
    const id = await draft();
    const noDates = await err(
      updateDraft(legal, id, {
        values: values(),
        body: "# SLA\n\n{{accountName}} pays {{annualValue}} for a while.",
      }),
    );
    expect(noDates?.code).toBe("VALIDATION");
    const body =
      "# SLA\n\n{{accountName}} owes {{annualValue}} from {{startDate}} to {{endDate}}, uptime {{uptime}}.";
    expect((await err(updateDraft(manager, id, { values: values(), body })))?.code).toBe(
      "FORBIDDEN",
    );
    // A manager still fills the blanks, and sending the unchanged wording back is not a reword.
    const same = (await getContract(manager, id))!.body;
    await updateDraft(manager, id, { values: values({ uptime: "99.5%" }), body: same });
    expect((await getContract(manager, id))!.wordingChanged).toBe(false);
    await updateDraft(admin, id, { values: values(), body });
    expect((await getContract(admin, id))!.text).toContain("owes");
  });

  it("only a draft can be edited or deleted; a rep can do neither", async () => {
    const id = await sentContract();
    expect((await err(updateDraft(legal, id, { values: values() })))?.code).toBe("CONFLICT");
    expect((await err(deleteDraft(legal, id)))?.code).toBe("CONFLICT");
    const d = await draft();
    expect((await err(deleteDraft(rep, d)))?.code).toBe("FORBIDDEN");
  });

  it("deletes a draft, audited", async () => {
    const id = await draft();
    await deleteDraft(legal, id);
    expect(await org.db.contract.findUnique({ where: { id } })).toBeNull();
    expect(
      await org.db.auditLog.count({
        where: { entity: "Contract", entityId: id, action: "DELETE" },
      }),
    ).toBe(1);
  });

  it("duplicates any contract as a new draft with the same terms", async () => {
    const id = await sentContract();
    const copy = await duplicateContract(legal, id);
    const c = await org.db.contract.findUniqueOrThrow({ where: { id: copy.id } });
    expect(c.status).toBe("DRAFT");
    expect(c.title).toMatch(/^Copy of /);
    expect(c.annualValue).toBe(12_000_000);
  });
});

describe("out for signature", () => {
  it("cancelling closes every link, emails waiting signers and keeps the reason", async () => {
    const id = await sentContract();
    const token = (await org.db.signer.findFirstOrThrow({ where: { contractId: id } })).token;
    const before = sent.length;
    await voidContract(legal, id, { reason: "Terms changed" }, deps);
    const c = await org.db.contract.findUniqueOrThrow({ where: { id } });
    expect(c).toMatchObject({ status: "VOIDED", voidReason: "Terms changed" });
    expect((await getSigningView(token))?.state).toBe("closed");
    expect(sent.length - before).toBe(1);
    expect(JSON.stringify(sent.at(-1)!.body)).toContain("Terms changed");
    expect((await err(voidContract(legal, id, { reason: "again" }, deps)))?.code).toBe("CONFLICT");
  });

  it("a cancel needs a reason", async () => {
    const id = await sentContract();
    expect((await err(voidContract(legal, id, { reason: "" }, deps)))?.code).toBe("VALIDATION");
  });

  it("a resend gives a new link and the old one stops working", async () => {
    const id = await sentContract();
    const s = await org.db.signer.findFirstOrThrow({ where: { contractId: id } });
    await resendSigningLink(legal, id, s.id, deps);
    const after = await org.db.signer.findUniqueOrThrow({ where: { id: s.id } });
    expect(after.token).not.toBe(s.token);
    expect(await getSigningView(s.token)).toBeNull();
    expect((await getSigningView(after.token))?.state).toBe("ready");
    expect(JSON.stringify(sent.at(-1)!.body)).toContain(after.token);
  });

  it("refuses a resend to a signer whose turn hasn't come", async () => {
    const id = await sentContract([
      { name: "A One", email: "a@one.example" },
      { name: "B Two", email: "b@two.example" },
    ]);
    const second = await org.db.signer.findFirstOrThrow({ where: { contractId: id, order: 2 } });
    expect((await err(resendSigningLink(legal, id, second.id, deps)))?.code).toBe("CONFLICT");
  });

  it("an expired link says so", async () => {
    const id = await sentContract();
    const s = await org.db.signer.findFirstOrThrow({ where: { contractId: id } });
    await org.db.signer.update({
      where: { id: s.id },
      data: { expiresAt: new Date(Date.now() - DAY) },
    });
    expect((await getSigningView(s.token))?.state).toBe("expired");
  });

  it("reminds a waiting signer every 3 days, 3 times at most", async () => {
    const id = await sentContract();
    const s = await org.db.signer.findFirstOrThrow({ where: { contractId: id } });
    const t0 = s.sentAt!;
    const at = (days: number) => new Date(t0.getTime() + days * DAY);
    const count = async () =>
      (await org.db.signer.findUniqueOrThrow({ where: { id: s.id } })).reminderCount;
    await sendSigningReminders(org.id, at(1), deps);
    expect(await count()).toBe(0);
    await sendSigningReminders(org.id, at(3), deps);
    expect(await count()).toBe(1);
    await sendSigningReminders(org.id, at(4), deps);
    expect(await count()).toBe(1);
    await sendSigningReminders(org.id, at(6), deps);
    await sendSigningReminders(org.id, at(9), deps);
    await sendSigningReminders(org.id, at(12), deps);
    expect(await count()).toBe(3);
  });
});

describe("by date", () => {
  it("signed becomes active on its start date, and expired after its end date, audited", async () => {
    const now = new Date();
    const live = await signedContract(
      new Date(now.getTime() - 10 * DAY),
      new Date(now.getTime() + 300 * DAY),
    );
    const ended = await signedContract(
      new Date(now.getTime() - 400 * DAY),
      new Date(now.getTime() - 2 * DAY),
    );
    const future = await signedContract(
      new Date(now.getTime() + 10 * DAY),
      new Date(now.getTime() + 400 * DAY),
    );
    await syncContractLifecycle(org.id, now);
    const status = async (id: string) =>
      (await org.db.contract.findUniqueOrThrow({ where: { id } })).status;
    expect(await status(live)).toBe("ACTIVE");
    expect(await status(ended)).toBe("EXPIRED");
    expect(await status(future)).toBe("SIGNED");
    const again = await syncContractLifecycle(org.id, now);
    expect(again.changed).toBe(0);
  });

  it("terminates a live contract with its reason; it leaves live value", async () => {
    const now = new Date();
    const id = await signedContract(
      new Date(now.getTime() - DAY),
      new Date(now.getTime() + 200 * DAY),
    );
    const before = (await listContracts(legal)).totals.live;
    await terminateContract(legal, id, { reason: "Customer closed the site" });
    const c = await org.db.contract.findUniqueOrThrow({ where: { id } });
    expect(c).toMatchObject({
      status: "TERMINATED",
      terminationReason: "Customer closed the site",
    });
    expect((await listContracts(legal)).totals.live).toBe(before - 12_000_000);
  });

  it("emails the account owner once per 90/60/30 mark", async () => {
    const now = new Date();
    const id = await signedContract(
      new Date(now.getTime() - 300 * DAY),
      new Date(now.getTime() + 80 * DAY),
    );
    const mine = () => sent.filter((x) => JSON.stringify(x.body).includes(id)).length;
    await sendRenewalEmails(org.id, now, deps);
    expect(mine()).toBe(1);
    await sendRenewalEmails(org.id, now, deps);
    expect(mine()).toBe(1);
    await sendRenewalEmails(org.id, new Date(now.getTime() + 25 * DAY), deps);
    expect(mine()).toBe(2);
    expect((await org.db.contract.findUniqueOrThrow({ where: { id } })).renewalNotifiedMark).toBe(
      60,
    );
  });
});

describe("renewals", () => {
  it("renews into a linked draft from the day after it ends, for the same length", async () => {
    const id = await signedContract(
      new Date("2026-01-01T00:00:00Z"),
      new Date("2026-12-31T00:00:00Z"),
    );
    const r = await renewContract(legal, id);
    const c = await org.db.contract.findUniqueOrThrow({ where: { id: r.id } });
    expect(c).toMatchObject({ status: "DRAFT", renewedFromId: id, annualValue: 12_000_000 });
    expect(c.startDate.toISOString().slice(0, 10)).toBe("2027-01-01");
    expect(c.endDate.toISOString().slice(0, 10)).toBe("2027-12-31");
    expect(c.title).toMatch(/renewal 2027$/);
    expect((await err(renewContract(legal, id)))?.code).toBe("CONFLICT");
    expect((await getContract(legal, id))?.renewal?.id).toBe(r.id);
  });

  it("can add a renewal deal for someone who edits deals", async () => {
    const id = await signedContract(
      new Date("2026-02-01T00:00:00Z"),
      new Date("2027-01-31T00:00:00Z"),
    );
    const r = await renewContract(manager, id, { createDeal: true });
    expect(r.dealId).toBeTruthy();
    const deal = await org.db.opportunity.findUniqueOrThrow({ where: { id: r.dealId! } });
    expect(deal).toMatchObject({ accountId, amount: 12_000_000 });
  });

  it("a draft can't be renewed", async () => {
    const id = await draft();
    expect((await err(renewContract(legal, id)))?.code).toBe("CONFLICT");
  });

  it("keeps the renewal deal on the draft, so the renewals page can point to it", async () => {
    const id = await signedContract(
      new Date("2026-03-01T00:00:00Z"),
      new Date("2027-02-28T00:00:00Z"),
    );
    const r = await renewContract(manager, id, { createDeal: true });
    const c = await org.db.contract.findUniqueOrThrow({ where: { id: r.id } });
    expect(c.opportunityId).toBe(r.dealId);
    const plain = await renewContract(
      legal,
      await signedContract(new Date("2026-04-01T00:00:00Z"), new Date("2027-03-31T00:00:00Z")),
    );
    expect(plain.dealId).toBeNull();
  });

  it("a voided renewal lets the contract be renewed again, audited", async () => {
    const id = await signedContract(
      new Date("2026-05-01T00:00:00Z"),
      new Date("2027-04-30T00:00:00Z"),
    );
    const first = await renewContract(legal, id);
    await org.db.contract.update({ where: { id: first.id }, data: { status: "VOIDED" } });
    const second = await renewContract(legal, id);
    expect(second.id).not.toBe(first.id);
    const old = await org.db.contract.findUniqueOrThrow({ where: { id: first.id } });
    expect(old).toMatchObject({ status: "VOIDED", renewedFromId: null });
    expect((await getContract(legal, id))?.renewal?.id).toBe(second.id);
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Contract", entityId: first.id, action: "UPDATE" },
    });
    expect(audit).not.toBeNull();
    // One that is not voided still blocks a second renewal.
    expect((await err(renewContract(legal, id)))?.code).toBe("CONFLICT");
  });
});

describe("templates", () => {
  it("an edit makes a new version; contracts already made keep their text", async () => {
    const id = await draft();
    const before = (await getContract(legal, id))!.text;
    const t = await updateTemplate(admin, templateId, {
      name: `${TAG} SLA`,
      body: "# SLA v2\n\nNew words for {{accountName}}: {{annualValue}} from {{startDate}} to {{endDate}}, uptime {{uptime}}.",
    });
    expect(t.version).toBe(2);
    expect((await getContract(legal, id))!.text).toBe(before);
    const fresh = await draft();
    expect((await getContract(legal, fresh))!.text).toContain("New words");
  });

  it("keeps each replaced text as a version an admin can read back", async () => {
    const t = (await getTemplate(admin, templateId))!;
    expect(t.versions.map((v) => [v.version, v.current])).toEqual([
      [2, true],
      [1, false],
    ]);
    expect(t.versions[0]!.body).toContain("New words");
    expect(t.versions[1]!.body).toContain("# SLA\n\n{{accountName}}: {{annualValue}}");
    expect(t.versions[0]!.by).toBe(admin.name);
    // Renaming alone is not a new version.
    const renamed = await updateTemplate(admin, templateId, { name: `${TAG} SLA`, body: t.body });
    expect(renamed.version).toBe(2);
    expect((await getTemplate(admin, templateId))!.versions).toHaveLength(2);
    expect(await getTemplate(legal, templateId)).toBeNull();
  });

  it("a template must carry the value and dates; only admins manage templates", async () => {
    const e = await err(
      createTemplate(admin, { name: "No dates", body: "Just some text {{accountName}} here." }),
    );
    expect(e?.code).toBe("VALIDATION");
    expect(
      (
        await err(
          createTemplate(legal, { name: "x", body: "{{annualValue}} {{startDate}} {{endDate}}" }),
        )
      )?.code,
    ).toBe("FORBIDDEN");
  });

  it("an archived template is not offered for new contracts", async () => {
    const t = await createTemplate(admin, {
      name: `${TAG} Old`,
      body: "Old {{annualValue}} {{startDate}} {{endDate}} text",
    });
    await setTemplateArchived(admin, t.id, true);
    expect((await listTemplates(legal)).map((x) => x.id)).not.toContain(t.id);
    const e = await err(createContract(legal, { templateId: t.id, accountId, values: values() }));
    expect(e?.code).toBe("VALIDATION");
  });
});

describe("BalloAds emails", () => {
  it("sends designed HTML saved as a BalloAds template, or the organisation's own template", async () => {
    await sentContract();
    const first = sent.at(-1)!.body;
    expect(first).toMatchObject({
      saveAsTemplate: true,
      templateName: "BalloCRM - Contract signing request",
    });
    expect(String(first.htmlBody)).toContain("@actionUrl");
    expect((first.variables as Record<string, string>).recipientName).toBe("Ruth Phiri");

    await saveEmailTemplates(admin, { signRequest: "42", reminder: "" });
    await sentContract();
    const second = sent.at(-1)!.body;
    expect(second.templateId).toBe(42);
    expect(second.htmlBody).toBeUndefined();
  });
});
