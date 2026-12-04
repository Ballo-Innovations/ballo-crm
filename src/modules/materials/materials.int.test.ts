import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import type { FileStore } from "@/modules/contracts/storage";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  materialLinkForContact,
  sendMaterial,
  setMaterialRetired,
  updateMaterial,
  uploadMaterial,
} from "./mutations";
import { getDealMaterials, listMaterials, openMaterialLink, readMaterial } from "./queries";

// E15-09 against a real database (the object store is an in-memory fake): who adds material,
// what a deal is offered, sending (with the count, timeline and do-not-contact), retiring, the
// public link, and isolation between organisations.
const TAG = `mt${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let marketing: SessionUser;
let rep: SessionUser;
let readonly: SessionUser;
let outsider: SessionUser;
let dealId: string;
let accountId: string;
let contactId: string;

const objects = new Map<string, Uint8Array>();
const store: FileStore = {
  async put(key, body) {
    objects.set(key, body);
  },
  async get(key) {
    const b = objects.get(key);
    if (!b) throw new Error("missing");
    return b;
  },
  async remove(key) {
    objects.delete(key);
  },
};
const sent: { to: string; text?: string }[] = [];
const email = {
  async send(msg: { to: string; subject: string; text?: string }) {
    sent.push(msg);
    return { ok: true as const, data: { messageId: `m${sent.length}` }, logId: null };
  },
};
const sms = {
  async send(to: string, text: string) {
    sent.push({ to, text });
    return {
      ok: true as const,
      data: { id: `s${sent.length}`, status: "SENT" as const },
      logId: null,
    };
  },
};
const pdf = (text = "%PDF-1.4 case study") => ({
  name: "case.pdf",
  type: "application/pdf",
  bytes: new TextEncoder().encode(text),
});
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const codeOf = (link: string) => link.split("/m/")[1]!;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  admin = await org.user("adm", "ADMIN");
  marketing = await org.user("mkt", "MARKETING");
  rep = await org.user("rep", "REP");
  readonly = await org.user("ro", "READONLY");
  outsider = await other.user("adm", "ADMIN");
  for (const code of ["FIB", "CLOUD"]) {
    await org.db.product.create({
      data: { code, name: `${TAG} ${code}`, category: "Connectivity", listPrice: 1 },
    });
  }
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Chipata Bank`, sector: "BANKING", ownerId: rep.id },
    })
  ).id;
  contactId = (
    await org.db.contact.create({
      data: {
        accountId,
        firstName: "Ruth",
        lastName: "Phiri",
        email: "ruth@chipata.example",
        phone: "+260971000222",
      },
    })
  ).id;
  dealId = (
    await org.db.opportunity.create({
      data: {
        name: `${TAG} Branch links`,
        accountId,
        ownerId: rep.id,
        amount: 1,
        stage: "PROPOSE",
        closeDate: new Date("2030-06-30"),
        productCodes: ["FIB"],
      },
    })
  ).id;
});

afterAll(async () => {
  await org.remove();
  await other.remove();
});

let bankId: string;
let cloudId: string;

describe("the library", () => {
  it("marketing, managers and admins add material; reps and read-only users cannot", async () => {
    for (const u of [rep, readonly]) {
      expect(
        (await caught(uploadMaterial(u, { title: "x", kind: "DATASHEET" }, pdf(), { store }))).code,
      ).toBe("FORBIDDEN");
    }
    const bank = await uploadMaterial(
      marketing,
      {
        title: "Bank branch case study",
        kind: "CASE_STUDY",
        sector: "BANKING",
        productCodes: ["FIB"],
      },
      pdf(),
      { store },
    );
    bankId = bank.id;
    cloudId = (
      await uploadMaterial(
        admin,
        { title: "Cloud datasheet", kind: "DATASHEET", productCodes: ["CLOUD"] },
        pdf("%PDF cloud"),
        { store },
      )
    ).id;
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "SalesAsset", entityId: bank.id, action: "CREATE" },
    });
    expect(audit?.actorId).toBe(marketing.id);
    const view = await listMaterials(readonly);
    expect(view.canEdit).toBe(false);
    expect(view.items.map((i) => i.title).sort()).toEqual([
      "Bank branch case study",
      "Cloud datasheet",
    ]);
  });

  it("refuses unknown products and files not in the table", async () => {
    const bad = await caught(
      uploadMaterial(admin, { title: "x", kind: "OTHER", productCodes: ["NOPE"] }, pdf(), {
        store,
      }),
    );
    expect(bad.fields?.productCodes).toBe("Pick products from the list.");
    const exe = await caught(
      uploadMaterial(
        admin,
        { title: "x", kind: "OTHER" },
        { name: "x.exe", type: "", bytes: new Uint8Array([1]) },
        { store },
      ),
    );
    expect(exe.message).toMatch(/isn't a file type we keep/);
  });
});

describe("on a deal", () => {
  it("offers only material that fits the deal's sector and products", async () => {
    const d = await getDealMaterials(rep, dealId);
    expect(d.items.map((i) => i.title)).toEqual(["Bank branch case study"]);
    expect(d.contacts.map((c) => c.name)).toEqual(["Ruth Phiri"]);
    expect(d.canSend).toBe(true);
    expect((await getDealMaterials(readonly, dealId)).canSend).toBe(false);
  });

  it("sends by email with a working link, counts it and notes it on the timeline", async () => {
    const r = await sendMaterial(
      rep,
      bankId,
      dealId,
      { channel: "EMAIL", contactId, message: "Hello Ruth, here: {link}" },
      { email, sms },
    );
    expect(sent.at(-1)).toMatchObject({ to: "ruth@chipata.example" });
    expect(sent.at(-1)!.text).toContain(r.link);
    const opened = await openMaterialLink(codeOf(r.link), store);
    expect(new TextDecoder().decode(opened!.body)).toBe("%PDF-1.4 case study");
    const asset = await org.db.salesAsset.findUniqueOrThrow({ where: { id: bankId } });
    expect(asset.sentCount).toBe(1);
    const event = await org.db.engagementEvent.findFirst({
      where: { opportunityId: dealId, type: "EMAIL_OUT" },
    });
    expect(event?.title).toBe("Bank branch case study sent by email to Ruth Phiri");
    const link = await org.db.trackedLink.findUniqueOrThrow({ where: { code: codeOf(r.link) } });
    expect(link).toMatchObject({ assetId: bankId, opportunityId: dealId, contactId });
  });

  it("makes a link to copy, and refuses a contact on the do-not-contact list", async () => {
    const r = await sendMaterial(rep, bankId, dealId, { channel: "LINK" }, { email, sms });
    expect(r.link).toMatch(/\/m\/[A-Za-z0-9]{12}$/);
    await org.db.doNotContact.create({ data: { kind: "PHONE", value: "+260971000222" } });
    const err = await caught(
      sendMaterial(
        rep,
        bankId,
        dealId,
        { channel: "SMS", contactId, message: "{link}" },
        { email, sms },
      ),
    );
    expect(err.fields?.contactId).toBe("This contact is on the do-not-contact list.");
    expect((await org.db.salesAsset.findUniqueOrThrow({ where: { id: bankId } })).sentCount).toBe(
      2,
    );
  });

  it("read-only users cannot send", async () => {
    expect(
      (await caught(sendMaterial(readonly, bankId, dealId, { channel: "LINK" }, { email, sms })))
        .code,
    ).toBe("FORBIDDEN");
  });

  it("the composer's Attach menu issues a counted link for a contact", async () => {
    const { link } = await materialLinkForContact(rep, cloudId, contactId);
    expect((await openMaterialLink(codeOf(link), store))?.title).toBe("Cloud datasheet");
    expect((await org.db.salesAsset.findUniqueOrThrow({ where: { id: cloudId } })).sentCount).toBe(
      1,
    );
  });
});

describe("retiring", () => {
  it("a retired item is no longer offered or sent, but its old links still open", async () => {
    const { link } = await sendMaterial(rep, bankId, dealId, { channel: "LINK" }, { email, sms });
    expect((await caught(setMaterialRetired(rep, bankId, true))).code).toBe("FORBIDDEN");
    await setMaterialRetired(marketing, bankId, true);
    expect((await getDealMaterials(rep, dealId)).items).toEqual([]);
    const err = await caught(
      sendMaterial(rep, bankId, dealId, { channel: "LINK" }, { email, sms }),
    );
    expect(err.code).toBe("CONFLICT");
    expect(await openMaterialLink(codeOf(link), store)).not.toBeNull();
    await setMaterialRetired(marketing, bankId, false);
    expect((await getDealMaterials(rep, dealId)).items).toHaveLength(1);
  });

  it("editing the tags changes where it is offered", async () => {
    await updateMaterial(admin, cloudId, {
      title: "Cloud datasheet",
      kind: "DATASHEET",
      productCodes: ["CLOUD", "FIB"],
    });
    expect((await getDealMaterials(rep, dealId)).items.map((i) => i.title)).toContain(
      "Cloud datasheet",
    );
  });

  it("an unknown or malformed code opens nothing", async () => {
    expect(await openMaterialLink("AAAAAAAAAAAA", store)).toBeNull();
    expect(await openMaterialLink("../etc", store)).toBeNull();
  });
});

describe("isolation", () => {
  it("another organisation cannot see, send, change or download this library", async () => {
    expect((await listMaterials(outsider)).items).toEqual([]);
    expect((await caught(getDealMaterials(outsider, dealId))).code).toBe("NOT_FOUND");
    expect(
      (await caught(sendMaterial(outsider, bankId, dealId, { channel: "LINK" }, { email, sms })))
        .code,
    ).toBe("NOT_FOUND");
    expect(
      (await caught(updateMaterial(outsider, bankId, { title: "x", kind: "OTHER" }))).code,
    ).toBe("NOT_FOUND");
    expect((await caught(setMaterialRetired(outsider, bankId, true))).code).toBe("NOT_FOUND");
    expect((await caught(readMaterial(outsider, bankId, store))).code).toBe("NOT_FOUND");
    expect((await caught(materialLinkForContact(outsider, cloudId, contactId))).code).toBe(
      "NOT_FOUND",
    );
    // Their own deal is not offered this organisation's material.
    const acc = await other.db.account.create({
      data: { name: `${TAG} Their bank`, sector: "BANKING", ownerId: outsider.id },
    });
    const deal = await other.db.opportunity.create({
      data: {
        name: `${TAG} Theirs`,
        accountId: acc.id,
        ownerId: outsider.id,
        amount: 1,
        stage: "PROPOSE",
        closeDate: new Date("2030-06-30"),
        productCodes: ["FIB"],
      },
    });
    expect((await getDealMaterials(outsider, deal.id)).items).toEqual([]);
  });
});
