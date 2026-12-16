import { deflateSync } from "node:zlib";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import type { OutboundEmail } from "@/modules/integrations/types";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { createContract, generateContractPdf, sendContract, signContract } from "./mutations";
import {
  contractFiles,
  getContract,
  getSigningView,
  listContracts,
  listRenewalWork,
  listRenewals,
  listTemplates,
  prefillFor,
} from "./queries";
import type { ObjectStore } from "./storage";

// ADR-005: the legal team of organisation A never sees, creates against or sends anything of
// organisation B through the contracts module, and a signing link works inside the organisation
// its token belongs to and nowhere else. Both organisations hold the same kind of data: an
// account, a template, a draft, a contract out for signature and one up for renewal.
const TAG = `cti${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const DAY = 86_400_000;
const NOW = new Date();
const SIGNER = { name: "Ruth Phiri", email: "ruth@kafue.example" };

type Side = {
  org: TestOrg;
  legal: SessionUser;
  accountId: string;
  wonId: string;
  templateId: string;
  draftId: string;
  sentId: string;
  renewalId: string;
  token: string;
};
let a: Side;
let b: Side;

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
const outbox: OutboundEmail[] = [];
const email = {
  async send(msg: OutboundEmail) {
    outbox.push(msg);
    return { ok: true as const, data: { messageId: `${TAG}-${outbox.length}` }, logId: null };
  },
};

const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

/** A real 64x24 greyscale PNG, as the signature pad would send. */
function pngDataUrl() {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const byte of buf) c = table[(c ^ byte) & 0xff]! ^ (c >>> 8);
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

const values = (accountName: string) => ({
  accountName,
  accountCity: "Lusaka",
  services: "Colocation",
  annualValue: "250,000",
  startDate: "2027-01-01",
  endDate: "2027-12-31",
  termMonths: "12",
  paymentTerms: "30 days",
  customerSignatory: SIGNER.name,
  customerTitle: "CFO",
});

async function seed(tag: string, label: string): Promise<Side> {
  const org = await createTestOrg(tag);
  const legal = await org.user("legal", "LEGAL");
  const rep = await org.user("rep", "REP");
  const accountName = `${TAG} ${label} Mills`;
  const accountId = (
    await org.db.account.create({
      data: { name: accountName, sector: "MINING", city: "Lusaka", ownerId: rep.id },
    })
  ).id;
  const wonId = (
    await org.db.opportunity.create({
      data: {
        accountId,
        name: `${TAG} ${label} won`,
        amount: 30_000_000,
        stage: "CLOSED_WON",
        closeDate: NOW,
        ownerId: rep.id,
        productCodes: [],
      },
    })
  ).id;
  const templateId = (
    await org.db.contractTemplate.create({
      data: {
        name: `${TAG} ${label} MSA`,
        body: "# MSA\n\nInfratel and {{accountName}} of {{accountCity}}: {{services}}, {{annualValue}} from {{startDate}} to {{endDate}}, {{termMonths}} months, {{paymentTerms}}.\n\n## Signatures\n\n{{customerSignatory}}, {{customerTitle}}.",
      },
    })
  ).id;
  const make = async (title: string) => {
    const c = await createContract(legal, {
      templateId,
      accountId,
      title: `${TAG} ${label} ${title}`,
      values: values(accountName),
    });
    await generateContractPdf(legal, c.id, { store });
    return c.id;
  };
  const draftId = await make("draft");
  const sentId = await make("sent");
  await sendContract(legal, sentId, { signers: [SIGNER] }, { email });
  const { token } = await org.db.signer.findFirstOrThrow({ where: { contractId: sentId } });
  const renewalId = (
    await org.db.contract.create({
      data: {
        accountId,
        templateId,
        title: `${TAG} ${label} renewal`,
        status: "ACTIVE",
        annualValue: 100,
        startDate: new Date(NOW.getTime() - 300 * DAY),
        endDate: new Date(NOW.getTime() + 20 * DAY),
        mergeData: {},
      },
    })
  ).id;
  return { org, legal, accountId, wonId, templateId, draftId, sentId, renewalId, token };
}

/** Everything of an organisation the contracts module could write, to compare before and after. */
const snapshot = async ({ org }: Side) => ({
  contracts: await org.db.contract.findMany({ orderBy: { id: "asc" } }),
  signers: await org.db.signer.findMany({ orderBy: { id: "asc" } }),
  templates: await org.db.contractTemplate.findMany({ orderBy: { id: "asc" } }),
  audits: await org.db.auditLog.count(),
});

beforeAll(async () => {
  a = await seed(`${TAG}-a`, "Alpha");
  b = await seed(`${TAG}-b`, "Bravo");
});

afterAll(async () => {
  await b?.org.remove();
  await a?.org.remove();
});

describe("contract reads stay inside the organisation", () => {
  it("listContracts shows only the organisation's own, also when searching for the other's", async () => {
    const mine = await listContracts(a.legal);
    expect(mine.rows.map((r) => r.id).sort()).toEqual([a.draftId, a.sentId, a.renewalId].sort());
    expect(mine.total).toBe(3);
    expect(mine.rows.every((r) => r.accountId === a.accountId)).toBe(true);
    // The tag is in both organisations' titles: the search still returns A's three.
    expect((await listContracts(a.legal, TAG)).rows).toHaveLength(3);
    expect(await listContracts(a.legal, "Bravo")).toMatchObject({ rows: [], total: 3 });
    expect((await listContracts(b.legal)).rows.map((r) => r.id).sort()).toEqual(
      [b.draftId, b.sentId, b.renewalId].sort(),
    );
  });

  it("getContract, contractFiles and prefillFor find nothing of the other organisation by id", async () => {
    for (const id of [b.draftId, b.sentId, b.renewalId]) {
      expect(await getContract(a.legal, id)).toBeNull();
      expect(await contractFiles(a.legal, id)).toBeNull();
    }
    expect(await prefillFor(a.legal, b.accountId, null)).toBeNull();
    expect(await prefillFor(a.legal, b.accountId, b.wonId)).toBeNull();
    // A's own account with B's won deal: the account prefills, the deal is not there.
    expect((await prefillFor(a.legal, a.accountId, b.wonId))?.opportunity).toBeNull();
    expect((await getContract(a.legal, a.draftId))?.id).toBe(a.draftId);
    expect((await getContract(b.legal, b.draftId))?.id).toBe(b.draftId);
  });

  it("listTemplates shows only the organisation's own templates", async () => {
    expect((await listTemplates(a.legal)).map((t) => t.id)).toEqual([a.templateId]);
    expect((await listTemplates(b.legal)).map((t) => t.id)).toEqual([b.templateId]);
  });

  it("listRenewals shows only the organisation's own contracts", async () => {
    expect((await listRenewals(a.legal, NOW)).map((r) => r.id)).toEqual([a.renewalId]);
    expect((await listRenewals(b.legal, NOW)).map((r) => r.id)).toEqual([b.renewalId]);
  });

  it("the renewals page shows only the organisation's own contracts", async () => {
    expect((await listRenewalWork(a.legal, NOW)).map((r) => r.id)).toEqual([a.renewalId]);
    expect((await listRenewalWork(b.legal, NOW)).map((r) => r.id)).toEqual([b.renewalId]);
  });
});

describe("contract writes do not cross organisations", () => {
  it("refuses a contract against the other organisation's account, template or won deal", async () => {
    const [beforeA, beforeB] = [await snapshot(a), await snapshot(b)];
    const input = values(`${TAG} Alpha Mills`);

    const account = await caught(
      createContract(a.legal, { templateId: a.templateId, accountId: b.accountId, values: input }),
    );
    expect(account.code).toBe("VALIDATION");
    expect(account.fields?.accountId).toBe("Pick an account.");

    const template = await caught(
      createContract(a.legal, { templateId: b.templateId, accountId: a.accountId, values: input }),
    );
    expect(template.code).toBe("VALIDATION");
    expect(template.fields?.templateId).toBe("Pick a template.");

    const deal = await caught(
      createContract(a.legal, {
        templateId: a.templateId,
        accountId: a.accountId,
        opportunityId: b.wonId,
        values: input,
      }),
    );
    expect(deal.code).toBe("VALIDATION");

    expect(await snapshot(a)).toEqual(beforeA);
    expect(await snapshot(b)).toEqual(beforeB);
  });

  it("generating or sending the other organisation's contract is NOT_FOUND and sends no email", async () => {
    const beforeB = await snapshot(b);
    const [filesBefore, mailBefore] = [files.size, outbox.length];
    const pdfBefore = files.get(`contracts/${b.draftId}/contract.pdf`);

    expect((await caught(generateContractPdf(a.legal, b.draftId, { store }))).code).toBe(
      "NOT_FOUND",
    );
    expect(
      (await caught(sendContract(a.legal, b.draftId, { signers: [SIGNER] }, { email }))).code,
    ).toBe("NOT_FOUND");

    expect(outbox.length).toBe(mailBefore);
    expect(files.size).toBe(filesBefore);
    expect(files.get(`contracts/${b.draftId}/contract.pdf`)).toBe(pdfBefore);
    expect(await snapshot(b)).toEqual(beforeB);
    expect(beforeB.contracts.find((c) => c.id === b.draftId)?.status).toBe("DRAFT");
    expect(await a.org.db.auditLog.count({ where: { entityId: b.draftId } })).toBe(0);
    // B's own legal team can still send it.
    await sendContract(b.legal, b.draftId, { signers: [SIGNER] }, { email });
    expect(outbox.length).toBe(mailBefore + 1);
  });
});

describe("a signing token works only inside its own organisation", () => {
  it("each token opens its own organisation's contract", async () => {
    expect(a.token).not.toBe(b.token);
    expect(await getSigningView(b.token)).toMatchObject({
      state: "ready",
      signer: { ...SIGNER, signedAt: null },
      contract: { title: `${TAG} Bravo sent`, accountName: `${TAG} Bravo Mills` },
    });
    expect((await getSigningView(a.token))?.contract.title).toBe(`${TAG} Alpha sent`);
    // The signer rows are filtered like everything else: A's client cannot read B's token.
    expect(await a.org.db.signer.findUnique({ where: { token: b.token } })).toBeNull();
  });

  it("signing with B's token signs B's contract, audits it in B and changes nothing of A", async () => {
    const beforeA = await snapshot(a);
    const auditsB = await b.org.db.auditLog.count();
    const keysBefore = new Set(files.keys());

    const r = await signContract(
      { token: b.token, signature: pngDataUrl(), consent: true },
      { ip: "10.0.0.7" },
      { store },
    );
    expect(r).toMatchObject({ status: "SIGNED", contractId: b.sentId });

    const signed = await b.org.db.contract.findUniqueOrThrow({
      where: { id: b.sentId },
      include: { signers: true },
    });
    expect(signed).toMatchObject({
      status: "SIGNED",
      signedPdfKey: `contracts/${b.sentId}/signed.pdf`,
    });
    expect(signed.signers[0]?.signedAt).not.toBeNull();
    expect(await b.org.db.auditLog.count()).toBe(auditsB + 1);
    expect(
      await b.org.db.auditLog.findFirst({
        where: { entity: "Contract", entityId: b.sentId, actorId: null },
      }),
    ).toMatchObject({ actorId: null, after: { status: "SIGNED", signedBy: SIGNER.name } });

    // A holds a contract sent to the same person: it is as it was, and still open to sign.
    expect(await snapshot(a)).toEqual(beforeA);
    expect(beforeA.contracts.find((c) => c.id === a.sentId)?.status).toBe("SENT");
    expect(beforeA.signers.find((s) => s.contractId === a.sentId)?.signedAt).toBeNull();
    expect((await getSigningView(a.token))?.state).toBe("ready");
    expect((await getSigningView(b.token))?.state).toBe("used");
    // The signature and the signed PDF went under B's contract and nowhere else.
    const written = [...files.keys()].filter((k) => !keysBefore.has(k));
    expect(written.length).toBeGreaterThan(0);
    expect(written.every((k) => k.startsWith(`contracts/${b.sentId}/`))).toBe(true);
    // The signed contract is B's to read, not A's.
    expect((await getContract(b.legal, b.sentId))?.status).toBe("SIGNED");
    expect(await getContract(a.legal, b.sentId)).toBeNull();
  });
});
