import { deflateSync } from "node:zlib";

import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { refreshInsights } from "@/modules/intelligence/mutations";
import { getAdapter, type RegistryConfig } from "@/modules/integrations/registry";
import type { HttpClient, OutboundEmail } from "@/modules/integrations/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { createContract, generateContractPdf, sendContract, signContract } from "./mutations";
import { getContract, getSigningView, listRenewalWork, listRenewals, prefillFor } from "./queries";
import type { ObjectStore } from "./storage";

// E7-02..E7-07 against a real database. The object store is in memory (S3 is I/O, not Prisma);
// email goes through the real registry with faked HTTP, so IntegrationLog rows are real.

const TAG = `ct${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const DAY = 86_400_000;
let org: TestOrg;
const logIds: string[] = [];
let legal: SessionUser;
let rep: SessionUser;
let accountId: string;
let wonId: string;
let openDealId: string;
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
const broken: ObjectStore = {
  put: async () => {
    throw new Error("storage down");
  },
  get: async () => {
    throw new Error("storage down");
  },
};

const config: RegistryConfig = {
  mode: "mock",
  integrationsUrl: "http://mock-integrations:4100",
  balloads: { appEnv: "local" },
};
const sent: string[] = [];
const http: HttpClient = async (req) => {
  sent.push(JSON.stringify(req));
  return { status: 200, body: { messageId: `${TAG}-${sent.length}` } };
};
const email = {
  async send(msg: OutboundEmail) {
    const res = await getAdapter("email", { organisationId: org.id, config, http }).send(msg);
    if (res.logId) logIds.push(res.logId);
    return res;
  },
};

/** A real 64x24 greyscale PNG, as the signature pad would send. */
function pngDataUrl() {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = table[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const [w, h] = [64, 24];
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 0, 0, 0, 0], 8);
  const raw = Buffer.alloc((w + 1) * h, 255);
  for (let y = 0; y < h; y++) raw[y * (w + 1)] = 0;
  for (let x = 4; x < 60; x++) raw[12 * (w + 1) + 1 + x] = (x * 7) % 256;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

const values = (over: Record<string, string> = {}) => ({
  accountName: `${TAG} Kafue Mills`,
  accountCity: "Lusaka",
  services: "Colocation",
  annualValue: "250,000",
  startDate: "2027-01-01",
  endDate: "2027-12-31",
  termMonths: "12",
  paymentTerms: "30 days",
  customerSignatory: "Ruth Phiri",
  customerTitle: "CFO",
  ...over,
});

const err = async (p: Promise<unknown>) =>
  (await p.then(
    () => null,
    (e: unknown) => e,
  )) as AppError | null;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  legal = await org.user("legal", "LEGAL");
  rep = await org.user("rep", "REP");
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Mills`, sector: "MINING", city: "Lusaka", ownerId: rep.id },
    })
  ).id;
  await org.db.contact.create({
    data: { accountId, firstName: "Ruth", lastName: "Phiri", title: "CFO", influence: 5 },
  });
  const deal = (stage: "CLOSED_WON" | "NEGOTIATE") =>
    org.db.opportunity.create({
      data: {
        accountId,
        name: `${TAG} ${stage}`,
        amount: 30_000_000,
        stage,
        closeDate: new Date(),
        ownerId: rep.id,
        productCodes: [],
      },
    });
  wonId = (await deal("CLOSED_WON")).id;
  openDealId = (await deal("NEGOTIATE")).id;
  templateId = (
    await org.db.contractTemplate.create({
      data: {
        name: `${TAG} MSA`,
        body: "# MSA\n\nInfratel and {{accountName}} of {{accountCity}}: {{services}}, {{annualValue}} from {{startDate}} to {{endDate}}, {{termMonths}} months, {{paymentTerms}}.\n\n## Signatures\n\n{{customerSignatory}}, {{customerTitle}}.",
      },
    })
  ).id;
});

afterAll(async () => {
  await org.remove();
});

describe("E7-02 new contract from a template", () => {
  it("prefills from the account and its top contact", async () => {
    const p = await prefillFor(legal, accountId, null);
    expect(p?.values).toMatchObject({
      accountName: `${TAG} Kafue Mills`,
      accountCity: "Lusaka",
      customerSignatory: "Ruth Phiri",
      customerTitle: "CFO",
    });
  });

  it("saves a DRAFT with mergeData, audited, whose text has nothing left in {{ }}", async () => {
    const c = await createContract(legal, { templateId, accountId, values: values() });
    const row = await org.db.contract.findUniqueOrThrow({ where: { id: c.id } });
    expect(row).toMatchObject({ status: "DRAFT", annualValue: 25_000_000, opportunityId: null });
    expect(row.mergeData).toMatchObject({ services: "Colocation" });
    expect(row.endDate.toISOString()).toBe("2027-12-31T00:00:00.000Z");
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Contract", entityId: c.id, action: "CREATE" },
    });
    expect(audit?.actorId).toBe(legal.id);
    expect((await getContract(legal, c.id))?.text).not.toMatch(/\{\{/);
  });

  it("validates required fields and dates", async () => {
    const e = await err(
      createContract(legal, {
        templateId,
        accountId,
        values: values({ services: "", endDate: "2026-01-01" }),
      }),
    );
    expect(e?.code).toBe("VALIDATION");
    expect(Object.keys(e?.fields ?? {})).toEqual(expect.arrayContaining(["services", "endDate"]));
  });

  it("is for LEGAL, MANAGER and ADMIN only", async () => {
    const e = await err(createContract(rep, { templateId, accountId, values: values() }));
    expect(e?.code).toBe("FORBIDDEN");
  });
});

describe("E7-07 from a won deal", () => {
  it("prefills the deal's annual value and saves opportunityId", async () => {
    const p = await prefillFor(legal, accountId, wonId);
    expect(p?.opportunity?.id).toBe(wonId);
    expect(p?.values.annualValue).toBe("300000");
    const c = await createContract(legal, {
      templateId,
      accountId,
      opportunityId: wonId,
      values: { ...values(), annualValue: p!.values.annualValue! },
    });
    const row = await org.db.contract.findUniqueOrThrow({ where: { id: c.id } });
    expect(row).toMatchObject({ opportunityId: wonId, annualValue: 30_000_000 });
  });

  it("refuses a deal that is not won", async () => {
    const e = await err(
      createContract(legal, { templateId, accountId, opportunityId: openDealId, values: values() }),
    );
    expect(e?.code).toBe("VALIDATION");
  });
});

describe("E7-03..E7-05 generate, send, sign", () => {
  let id: string;
  let tokens: string[] = [];
  beforeAll(async () => {
    id = (await createContract(legal, { templateId, accountId, values: values() })).id;
  });

  it("a storage failure leaves the contract a DRAFT without a PDF", async () => {
    await expect(generateContractPdf(legal, id, { store: broken })).rejects.toBeTruthy();
    expect(await org.db.contract.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: "DRAFT",
      pdfKey: null,
    });
  });

  it("cannot be sent before a PDF exists", async () => {
    const e = await err(
      sendContract(legal, id, { signers: [{ name: "A", email: "a@example.zm" }] }, { email }),
    );
    expect(e?.code).toBe("CONFLICT");
  });

  it("renders a PDF, stores it and saves its key, audited (TC-61)", async () => {
    await generateContractPdf(legal, id, { store });
    const row = await org.db.contract.findUniqueOrThrow({ where: { id } });
    expect(row.pdfKey).toBe(`contracts/${id}/contract.pdf`);
    expect(new TextDecoder().decode(files.get(row.pdfKey!)!.slice(0, 5))).toBe("%PDF-");
    const audits = await org.db.auditLog.count({
      where: { entity: "Contract", entityId: id, action: "UPDATE" },
    });
    expect(audits).toBe(1);
  });

  it("sends: ordered signers with unique tokens, emails logged, status SENT, audited", async () => {
    const before = sent.length;
    await sendContract(
      legal,
      id,
      {
        signers: [
          { name: "Ruth Phiri", email: "ruth@kafue.example" },
          { name: "Mwila Banda", email: "mwila@infratel.example" },
        ],
      },
      { email },
    );
    const signers = await org.db.signer.findMany({
      where: { contractId: id },
      orderBy: { order: "asc" },
    });
    expect(signers.map((s) => [s.name, s.order])).toEqual([
      ["Ruth Phiri", 1],
      ["Mwila Banda", 2],
    ]);
    tokens = signers.map((s) => s.token);
    expect(new Set(tokens).size).toBe(2);
    expect(tokens[0]!.length).toBeGreaterThanOrEqual(30);
    // Signers sign in order: only the first is emailed now, with our designed HTML.
    expect(sent.length - before).toBe(1);
    expect(sent.at(-1)).toContain(`/sign/${tokens[0]}`);
    expect(sent.at(-1)).toContain("htmlBody");
    expect(signers[0]!.sentAt).not.toBeNull();
    expect(signers[0]!.expiresAt).not.toBeNull();
    expect(signers[1]!.sentAt).toBeNull();
    expect((await getSigningView(tokens[1]!))?.state).toBe("waiting");
    const logs = await org.db.integrationLog.findMany({ where: { id: { in: logIds } } });
    expect(logs.filter((l) => l.adapter === "EMAIL" && l.status === "OK")).toHaveLength(1);
    expect((await org.db.contract.findUniqueOrThrow({ where: { id } })).status).toBe("SENT");
    const audits = await org.db.auditLog.count({
      where: { entity: "Contract", entityId: id, action: "UPDATE" },
    });
    expect(audits).toBe(2);
  });

  it("the first signature stamps a Signatures page and makes it PARTIALLY_SIGNED", async () => {
    expect((await getSigningView(tokens[0]!))?.state).toBe("ready");
    const r = await signContract(
      { token: tokens[0], signature: pngDataUrl(), consent: true },
      { ip: "10.0.0.7" },
      { store, email },
    );
    expect(r.status).toBe("PARTIALLY_SIGNED");
    // The next signer's turn: their email goes out and their link works now.
    expect(sent.at(-1)).toContain(`/sign/${tokens[1]}`);
    expect((await getSigningView(tokens[1]!))?.state).toBe("ready");
    // Not signed yet: nobody is told.
    expect(await org.db.notification.count({ where: { kind: "CONTRACT_SIGNED" } })).toBe(0);
    const row = await org.db.contract.findUniqueOrThrow({
      where: { id },
      include: { signers: true },
    });
    expect(row.signedPdfKey).toBe(`contracts/${id}/signed.pdf`);
    const signed = await PDFDocument.load(files.get(row.signedPdfKey!)!);
    const original = await PDFDocument.load(files.get(row.pdfKey!)!);
    expect(signed.getPageCount()).toBe(original.getPageCount() + 1);
    const s = row.signers.find((x) => x.token === tokens[0])!;
    expect(s).toMatchObject({
      ip: "10.0.0.7",
      signatureKey: `contracts/${id}/signatures/${s.id}.png`,
    });
    expect(s.signedAt).not.toBeNull();
  });

  it("a used token is rejected (TC-63)", async () => {
    expect((await getSigningView(tokens[0]!))?.state).toBe("used");
    const e = await err(
      signContract(
        { token: tokens[0], signature: pngDataUrl(), consent: true },
        { ip: null },
        { store, email },
      ),
    );
    expect(e?.code).toBe("CONFLICT");
  });

  it("rejects an unknown token, a missing signature and missing consent", async () => {
    const fake = "x".repeat(32);
    expect(await getSigningView(fake)).toBeNull();
    const unknown = await err(
      signContract(
        { token: fake, signature: pngDataUrl(), consent: true },
        { ip: null },
        { store, email },
      ),
    );
    expect(unknown?.code).toBe("NOT_FOUND");
    const blank = await err(
      signContract(
        { token: tokens[1], signature: "data:image/png;base64,AAAA", consent: true },
        { ip: null },
        { store, email },
      ),
    );
    expect(blank?.code).toBe("VALIDATION");
    const noConsent = await err(
      signContract(
        { token: tokens[1], signature: pngDataUrl(), consent: false },
        { ip: null },
        { store, email },
      ),
    );
    expect(noConsent?.code).toBe("VALIDATION");
  });

  it("the last signature makes it SIGNED, both stamps on the one Signatures page (TC-62)", async () => {
    const r = await signContract(
      { token: tokens[1], signature: pngDataUrl(), consent: true },
      { ip: null },
      { store, email },
    );
    expect(r.status).toBe("SIGNED");
    // The account owner (rep) and the sender (legal) each hear it once; it opens the contract.
    for (const userId of [rep.id, legal.id]) {
      const notes = await org.db.notification.findMany({
        where: { userId, kind: "CONTRACT_SIGNED" },
      });
      expect(notes).toHaveLength(1);
      expect(notes[0]).toMatchObject({ href: `/contracts?open=${id}` });
    }
    const signed = await PDFDocument.load(files.get(`contracts/${id}/signed.pdf`)!);
    const original = await PDFDocument.load(files.get(`contracts/${id}/contract.pdf`)!);
    expect(signed.getPageCount()).toBe(original.getPageCount() + 1);
  });
});

describe("contract signed notification", () => {
  it("tells one person once when the account owner sent it", async () => {
    const manager = await org.user("mgr2", "MANAGER");
    const mgr = manager;
    const acc = await org.db.account.create({
      data: { name: `${TAG} Owned Sender`, sector: "MINING", city: "Ndola", ownerId: mgr.id },
    });
    try {
      const id = (
        await createContract(manager, { templateId, accountId: acc.id, values: values() })
      ).id;
      await generateContractPdf(manager, id, { store });
      await sendContract(
        manager,
        id,
        { signers: [{ name: "Ruth Phiri", email: "ruth@kafue.example" }] },
        { email },
      );
      const token = (await org.db.signer.findFirstOrThrow({ where: { contractId: id } })).token;
      const r = await signContract(
        { token, signature: pngDataUrl(), consent: true },
        { ip: null },
        { store, email },
      );
      expect(r.status).toBe("SIGNED");
      const notes = await org.db.notification.findMany({
        where: { kind: "CONTRACT_SIGNED", href: `/contracts?open=${id}` },
      });
      expect(notes.map((n) => n.userId)).toEqual([mgr.id]);
    } finally {
      await org.db.contract.deleteMany({ where: { accountId: acc.id } });
      await org.db.account.delete({ where: { id: acc.id } });
    }
  });
});

describe("E7-06 renewals and their insights (TC-64)", () => {
  it("lists contracts ending within 90 days with their mark; one insight each, not duplicated", async () => {
    const now = new Date();
    const mk = (days: number) =>
      org.db.contract.create({
        data: {
          accountId,
          templateId,
          title: `${TAG} renews in ${days}`,
          status: "ACTIVE",
          annualValue: 100,
          startDate: new Date(now.getTime() - 300 * DAY),
          endDate: new Date(now.getTime() + days * DAY),
          mergeData: {},
        },
      });
    const a = await mk(20);
    const b = await mk(75);
    await mk(120);
    const rows = (await listRenewals(legal, now)).filter((r) => r.accountId === accountId);
    expect(rows.map((r) => [r.id, r.mark])).toEqual([
      [a.id, 30],
      [b.id, 90],
    ]);

    await refreshInsights(org.db, now);
    await refreshInsights(org.db, now);
    const insights = await org.db.insight.findMany({
      where: { accountId, type: "CONTRACT_RENEWAL" },
    });
    expect(insights.map((i) => i.linkHref).sort()).toEqual(
      [
        `/contracts/renewals?open=${a.id}&mark=30`,
        `/contracts/renewals?open=${b.id}&mark=90`,
      ].sort(),
    );
  });
});

describe("the renewals page (page review): due, lapsed until renewed, drafts, signers and cases", () => {
  const now = new Date();
  const at = (days: number) => new Date(now.getTime() + days * DAY);
  let acct: string;
  const contract = (
    title: string,
    status: "ACTIVE" | "SIGNED" | "EXPIRED" | "TERMINATED" | "DRAFT" | "SENT" | "PARTIALLY_SIGNED" | "VOIDED",
    endsIn: number,
    renewedFromId: string | null = null,
  ) =>
    org.db.contract.create({
      data: {
        accountId: acct,
        templateId,
        title: `${TAG} Ndola Grain - ${title}`,
        status,
        annualValue: 50_000_000,
        startDate: at(endsIn - 365),
        endDate: at(endsIn),
        mergeData: { customerSignatory: "Ruth Phiri", customerTitle: "Finance director" },
        renewedFromId,
      },
    });

  beforeAll(async () => {
    acct = (
      await org.db.account.create({
        data: { name: `${TAG} Ndola Grain`, sector: "MINING", city: "Ndola", ownerId: rep.id },
      })
    ).id;
  });

  it("lists due and lapsed contracts, soonest first, and drops renewed, far and closed ones", async () => {
    const due = await contract("due", "ACTIVE", 20);
    const drafted = await contract("drafted", "ACTIVE", 75);
    const lapsed = await contract("lapsed", "EXPIRED", -10);
    const longAgo = await contract("long ago", "EXPIRED", -400);
    const renewed = await contract("renewed", "EXPIRED", -5);
    const voided = await contract("voided", "SIGNED", 40);
    await contract("far", "ACTIVE", 120);
    await contract("terminated", "TERMINATED", 10);
    // The renewal contracts themselves start after the old ones and end a year later.
    await contract("drafted renewal", "DRAFT", 440, drafted.id);
    await contract("renewed renewal", "ACTIVE", 360, renewed.id);
    await contract("voided renewal", "VOIDED", 405, voided.id);

    const rows = (await listRenewalWork(legal, now)).filter((r) => r.accountId === acct);
    expect(rows.map((r) => [r.id, r.bucket, r.stage])).toEqual([
      [longAgo.id, "late", "none"],
      [lapsed.id, "late", "none"],
      [due.id, "30", "none"],
      [voided.id, "60", "none"],
      [drafted.id, "90", "draft"],
    ]);
    expect(rows.find((r) => r.id === voided.id)?.renewal).toBeNull();
    expect(rows.find((r) => r.id === lapsed.id)?.days).toBe(-10);
    expect(rows.find((r) => r.id === drafted.id)?.renewal?.title).toMatch(/drafted renewal$/);
  });

  it("carries the draft's signers, the owner, the customer's signatory and the open cases", async () => {
    const c = await contract("out", "ACTIVE", 50);
    const out = await contract("out renewal", "PARTIALLY_SIGNED", 415, c.id);
    await org.db.signer.createMany({
      data: [
        {
          contractId: out.id,
          name: "Ruth Phiri",
          email: "ruth@ndola.example",
          order: 1,
          token: `${TAG}-renewal-1`,
          sentAt: at(-6),
          viewedAt: at(-5),
          signedAt: at(-4),
        },
        {
          contractId: out.id,
          name: "Lewis Chanda",
          email: "lewis@ndola.example",
          order: 2,
          token: `${TAG}-renewal-2`,
          sentAt: at(-4),
          expiresAt: at(26),
        },
      ],
    });
    await org.db.supportCase.createMany({
      data: [
        { accountId: acct, subject: "Change the billing contact", severity: "LOW", status: "PENDING", openedAt: at(-20) },
        { accountId: acct, subject: "Depot offline", severity: "HIGH", openedAt: at(-2) },
        { accountId: acct, subject: "Old outage", severity: "CRITICAL", status: "RESOLVED", openedAt: at(-30) },
      ],
    });

    const row = (await listRenewalWork(legal, now)).find((r) => r.id === c.id)!;
    expect(row).toMatchObject({
      stage: "out",
      bucket: "60",
      owner: { id: rep.id },
      signatory: { name: "Ruth Phiri", title: "Finance director" },
      templateName: `${TAG} MSA`,
    });
    expect(row.renewal).toMatchObject({
      id: out.id,
      status: "PARTIALLY_SIGNED",
      sentAt: at(-6).toISOString(),
      signedAt: null,
    });
    expect(row.renewal?.signers.map((s) => [s.name, s.state])).toEqual([
      ["Ruth Phiri", "used"],
      ["Lewis Chanda", "ready"],
    ]);
    expect(row.cases.map((x) => [x.subject, x.status])).toEqual([
      ["Depot offline", "OPEN"],
      ["Change the billing contact", "PENDING"],
    ]);
  });

  it("is limited to the accounts a person may see", async () => {
    const other = await org.user("rep-b", "REP", "team-b");
    const mine = await listRenewalWork(rep, now);
    expect(mine.some((r) => r.accountId === acct)).toBe(true);
    expect((await listRenewalWork(other, now)).some((r) => r.accountId === acct)).toBe(false);
  });
});
