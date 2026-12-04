import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { eraseAccount, exportAccount } from "@/modules/cims/mutations";
import type { FileStore } from "@/modules/contracts/storage";
import { convertLead } from "@/modules/pipeline/mutations";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { deleteFile, renameFile, uploadFile } from "./mutations";
import { listFiles, readFile } from "./queries";

// E15-06 against a real database (the object store is an in-memory fake): who may upload,
// download and delete, refused files, lead conversion, erase and export, and isolation.
const TAG = `fl${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let other: TestOrg;
let admin: SessionUser;
let manager: SessionUser;
let rep: SessionUser;
let rep2: SessionUser;
let readonly: SessionUser;
let outsider: SessionUser;
let accountId: string;
let dealId: string;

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
const pdf = (name = "Survey.pdf", text = "%PDF-1.4 survey") => ({
  name,
  type: "application/pdf",
  size: text.length,
  bytes: new TextEncoder().encode(text),
});
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;

beforeAll(async () => {
  org = await createTestOrg(TAG);
  other = await createTestOrg(`${TAG}x`);
  admin = await org.user("adm", "ADMIN");
  manager = await org.user("mgr", "MANAGER");
  rep = await org.user("rep", "REP");
  rep2 = await org.user("rep2", "REP");
  readonly = await org.user("ro", "READONLY");
  outsider = await other.user("adm", "ADMIN");
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  dealId = (
    await org.db.opportunity.create({
      data: {
        name: `${TAG} Racks`,
        accountId,
        ownerId: rep.id,
        amount: 1,
        stage: "PROPOSE",
        closeDate: new Date("2030-06-30"),
      },
    })
  ).id;
});

afterAll(async () => {
  await org.remove();
  await other.remove();
});

describe("uploading", () => {
  it("stores the file under the organisation's prefix, lists it and audits it", async () => {
    const f = await uploadFile(rep, { type: "opportunity", id: dealId }, pdf(), { store });
    expect(f).toMatchObject({ name: "Survey.pdf", mime: "application/pdf", size: 15 });
    const row = await org.db.attachment.findUniqueOrThrow({ where: { id: f.id } });
    expect(row.storageKey.startsWith(`org/${org.id}/files/`)).toBe(true);
    expect(objects.has(row.storageKey)).toBe(true);
    const view = await listFiles(rep, { type: "opportunity", id: dealId });
    expect(view.canUpload).toBe(true);
    expect(view.files.map((x) => x.name)).toEqual(["Survey.pdf"]);
    expect(view.files[0]!.canDelete).toBe(true);
    const audit = await org.db.auditLog.findFirst({
      where: { entity: "Attachment", entityId: f.id, action: "CREATE" },
    });
    expect(audit?.actorId).toBe(rep.id);
  });

  it("refuses a file not in the table, saying why, and stores nothing", async () => {
    const before = objects.size;
    const err = await caught(
      uploadFile(
        rep,
        { type: "opportunity", id: dealId },
        { name: "tool.exe", type: "", size: 3, bytes: new Uint8Array([1, 2, 3]) },
        { store },
      ),
    );
    expect(err.code).toBe("VALIDATION");
    expect(err.message).toMatch(/^tool\.exe isn't a file type we keep/);
    expect(objects.size).toBe(before);
  });

  it("read-only users, and reps on someone else's record, cannot upload", async () => {
    expect(
      (await caught(uploadFile(readonly, { type: "account", id: accountId }, pdf(), { store })))
        .code,
    ).toBe("FORBIDDEN");
    expect(
      (await caught(uploadFile(rep2, { type: "account", id: accountId }, pdf(), { store }))).code,
    ).toMatch(/FORBIDDEN|NOT_FOUND/);
    await uploadFile(manager, { type: "account", id: accountId }, pdf("Plan.pdf"), { store });
  });
});

describe("downloading", () => {
  it("returns the bytes only to someone who can open the record", async () => {
    const [f] = (await listFiles(rep, { type: "opportunity", id: dealId })).files;
    const got = await readFile(readonly, f!.id, store);
    expect(new TextDecoder().decode(got.body)).toBe("%PDF-1.4 survey");
    expect(got).toMatchObject({ name: "Survey.pdf", mime: "application/pdf" });
    expect((await caught(readFile(outsider, f!.id, store))).code).toBe("NOT_FOUND");
  });

  it("a rep who cannot see the deal cannot download its files", async () => {
    const [f] = (await listFiles(rep, { type: "opportunity", id: dealId })).files;
    const r2 = await caught(readFile(rep2, f!.id, store));
    // A rep with no team sees only their own records.
    expect(r2.code).toBe("NOT_FOUND");
  });
});

describe("renaming and deleting", () => {
  it("renames keeping the type, then deletes the row and the stored object", async () => {
    const f = await uploadFile(rep, { type: "opportunity", id: dealId }, pdf("Old.pdf"), { store });
    const renamed = await renameFile(rep, f.id, { name: "Signed survey" });
    expect(renamed.name).toBe("Signed survey.pdf");
    const key = (await org.db.attachment.findUniqueOrThrow({ where: { id: f.id } })).storageKey;
    expect((await caught(deleteFile(readonly, f.id, { store }))).code).toBe("FORBIDDEN");
    await deleteFile(rep, f.id, { store });
    expect(await org.db.attachment.findUnique({ where: { id: f.id } })).toBeNull();
    expect(objects.has(key)).toBe(false);
    const audit = await org.db.auditLog.count({
      where: { entity: "Attachment", entityId: f.id, action: { in: ["UPDATE", "DELETE"] } },
    });
    expect(audit).toBe(2);
  });
});

describe("lead conversion", () => {
  it("moves the lead's files to the account it becomes", async () => {
    const lead = await org.db.lead.create({
      data: {
        company: `${TAG} Chipata Mills`,
        contactName: "Ruth Phiri",
        email: "ruth@chipata.example",
        sector: "RETAIL",
        status: "QUALIFIED",
        ownerId: rep.id,
      },
    });
    const f = await uploadFile(rep, { type: "lead", id: lead.id }, pdf("Brief.pdf"), { store });
    const r = await convertLead(rep, lead.id, {
      accountId: "",
      sector: "",
      name: `${TAG} Mills deal`,
      amount: "100,000",
      closeDate: "2030-03-31",
    });
    const row = await org.db.attachment.findUniqueOrThrow({ where: { id: f.id } });
    expect(row).toMatchObject({ leadId: null, accountId: r.accountId });
    expect(
      (await listFiles(rep, { type: "account", id: r.accountId })).files.map((x) => x.name),
    ).toEqual(["Brief.pdf"]);
  });
});

describe("data protection", () => {
  it("export lists the account's and its deals' files; erase deletes them", async () => {
    const bundle = await exportAccount(admin, accountId);
    expect(bundle.files.map((f) => f.name).sort()).toEqual(["Plan.pdf", "Survey.pdf"]);
    const keys = (
      await org.db.attachment.findMany({
        where: { OR: [{ accountId }, { opportunity: { accountId } }] },
      })
    ).map((a) => a.storageKey);
    const r = await eraseAccount(admin, accountId, { store });
    expect(r.filesDeleted).toBe(2);
    expect(keys.every((k) => !objects.has(k))).toBe(true);
    expect(await org.db.attachment.count({ where: { accountId } })).toBe(0);
  });
});

describe("isolation", () => {
  it("another organisation cannot list, upload to, change or download this one's files", async () => {
    const f = await uploadFile(rep, { type: "opportunity", id: dealId }, pdf("Mine.pdf"), {
      store,
    });
    expect((await caught(listFiles(outsider, { type: "opportunity", id: dealId }))).code).toBe(
      "NOT_FOUND",
    );
    expect(
      (await caught(uploadFile(outsider, { type: "opportunity", id: dealId }, pdf(), { store })))
        .code,
    ).toBe("NOT_FOUND");
    expect((await caught(renameFile(outsider, f.id, { name: "x" }))).code).toBe("NOT_FOUND");
    expect((await caught(deleteFile(outsider, f.id, { store }))).code).toBe("NOT_FOUND");
    expect((await caught(readFile(outsider, f.id, store))).code).toBe("NOT_FOUND");
    expect(await other.db.attachment.count()).toBe(0);
  });
});
