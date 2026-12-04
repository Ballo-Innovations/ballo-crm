import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { createTestOrg, type TestOrg } from "@/test/tenant";
import { updateAccount } from "@/modules/accounts/mutations";
import { listAccounts } from "@/modules/accounts/queries";
import { parseListParams } from "@/modules/accounts/service";
import { exportCsv } from "@/modules/csv/queries";
import { importLeads } from "@/modules/csv/mutations";
import { createLead, updateLead } from "@/modules/pipeline/mutations";
import { listLeads } from "@/modules/pipeline/queries";
import { parseLeadListParams } from "@/modules/pipeline/service";
import { searchRecords } from "@/modules/search/queries";

import {
  createCustomField,
  deleteCustomField,
  moveCustomField,
  updateCustomField,
} from "./mutations";
import { listActiveDefs, listCustomFields } from "./queries";

// E18-03: admins define fields per record type; values are checked against them on save,
// show in lists, filters, search, CSV and the API; switching off keeps values, deleting clears
// them; a required field added later does not stop other changes to older records.
const TAG = `cf${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
let org: TestOrg;
let admin: SessionUser;
let rep: SessionUser;
let regionId: string;

const leadParams = (raw: Record<string, string>) =>
  parseLeadListParams({ q: TAG, ...raw, pageSize: "100" });

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("admin", "ADMIN");
  rep = await org.user("rep", "REP");
});

afterAll(async () => {
  await org?.remove();
});

describe("defining fields", () => {
  it("an admin adds a field; its key comes from the name; audited", async () => {
    const f = await createCustomField(admin, {
      entity: "LEAD",
      label: "Region",
      type: "SELECT",
      options: "Lusaka\nCopperbelt",
      required: false,
    });
    regionId = f.id;
    expect(f).toMatchObject({ key: "region", type: "SELECT", options: ["Lusaka", "Copperbelt"] });
    expect(
      await platformDb.auditLog.count({
        where: {
          organisationId: org.id,
          entity: "CustomFieldDef",
          entityId: f.id,
          action: "CREATE",
        },
      }),
    ).toBe(1);
    await createCustomField(admin, { entity: "LEAD", label: "PO number", type: "TEXT" });
    await createCustomField(admin, { entity: "LEAD", label: "Sites", type: "NUMBER" });
  });

  it("a rep cannot, and the same name twice on one record type is refused", async () => {
    expect(
      (await caught(createCustomField(rep, { entity: "LEAD", label: "X", type: "TEXT" }))).code,
    ).toBe("FORBIDDEN");
    expect(
      (await caught(createCustomField(admin, { entity: "LEAD", label: "region", type: "TEXT" })))
        .code,
    ).toBe("CONFLICT");
  });

  it("orders fields and moves one", async () => {
    const before = (await listCustomFields(admin, "LEAD")).fields.map((f) => f.key);
    expect(before).toEqual(["region", "po_number", "sites"]);
    await moveCustomField(admin, regionId, "down");
    expect((await listCustomFields(admin, "LEAD")).fields.map((f) => f.key)).toEqual([
      "po_number",
      "region",
      "sites",
    ]);
  });
});

describe("values on records", () => {
  let leadId: string;

  it("a lead saves its values, checked by type; a bad one is refused under its form name", async () => {
    const bad = await caught(
      createLead(rep, { company: `${TAG} Kafue Foods`, contactName: "Mwila", "cf.sites": "many" }),
    );
    expect(bad.code).toBe("VALIDATION");
    expect(bad.fields).toEqual({ "cf.sites": "Enter a number for Sites." });

    const lead = await createLead(rep, {
      company: `${TAG} Kafue Foods`,
      contactName: "Mwila",
      "cf.region": "copperbelt",
      "cf.po_number": "PO-7781",
      "cf.sites": "3",
    });
    leadId = lead.id;
    expect(lead.customFields).toEqual({ region: "Copperbelt", po_number: "PO-7781", sites: 3 });

    // The API's customFields object works the same way, and returns it in the list.
    const api = await createLead(rep, {
      company: `${TAG} Chisamba Mills`,
      contactName: "Ruth",
      customFields: { region: "Lusaka" },
    });
    const { rows } = await listLeads(rep, leadParams({}));
    expect(rows.find((r) => r.id === api.id)?.customFields).toEqual({ region: "Lusaka" });
  });

  it("filters by a field and finds text custom values in search", async () => {
    const copper = await listLeads(rep, leadParams({ "cf.region": "Copperbelt" }));
    expect(copper.rows.map((r) => r.id)).toEqual([leadId]);
    const blank = await listLeads(rep, parseLeadListParams({ "cf.sites": "__blank", q: TAG }));
    expect(blank.rows.map((r) => r.company)).toEqual([`${TAG} Chisamba Mills`]);
    const found = await listLeads(rep, parseLeadListParams({ q: `PO-7781` }));
    expect(found.rows.map((r) => r.id)).toEqual([leadId]);
  });

  it("a required field added later does not stop other changes, until the form saves it", async () => {
    await createCustomField(admin, {
      entity: "LEAD",
      label: "Budget holder",
      type: "TEXT",
      required: true,
    });
    // An update without custom values (the API, a status change) goes through.
    const saved = await updateLead(rep, leadId, {
      company: `${TAG} Kafue Foods`,
      contactName: "Mwila B",
    });
    expect(saved.customFields).toMatchObject({ region: "Copperbelt" });
    // The form names every field: then the new one is required.
    const err = await caught(
      updateLead(rep, leadId, {
        company: `${TAG} Kafue Foods`,
        contactName: "Mwila B",
        "cf.region": "Copperbelt",
        "cf.budget_holder": "",
      }),
    );
    expect(err.fields).toEqual({ "cf.budget_holder": "Enter Budget holder." });
    // Clearing one value keeps the others.
    const cleared = await updateLead(rep, leadId, {
      company: `${TAG} Kafue Foods`,
      contactName: "Mwila B",
      "cf.region": "",
      "cf.budget_holder": "Ruth",
    });
    expect(cleared.customFields).toEqual({ po_number: "PO-7781", sites: 3, budget_holder: "Ruth" });
  });

  it("switching a field off hides it and keeps its values", async () => {
    const po = (await listCustomFields(admin, "LEAD")).fields.find((f) => f.key === "po_number")!;
    await updateCustomField(admin, po.id, { active: false });
    expect((await listActiveDefs(rep)).map((d) => d.key)).not.toContain("po_number");
    const lead = await org.db.lead.findUniqueOrThrow({ where: { id: leadId } });
    expect(lead.customFields).toMatchObject({ po_number: "PO-7781" });
    // An off field cannot be filled or filtered.
    const saved = await updateLead(rep, leadId, {
      company: `${TAG} Kafue Foods`,
      contactName: "Mwila B",
      "cf.po_number": "changed",
      "cf.budget_holder": "Ruth",
    });
    expect(saved.customFields).toMatchObject({ po_number: "PO-7781" });
    await updateCustomField(admin, po.id, { active: true });
  });

  it("exports and imports the fields as columns by their names", async () => {
    const out = await exportCsv(rep, "leads", { q: TAG });
    const [header, ...lines] = out.csv.split("\r\n").filter(Boolean);
    expect(header).toContain("PO number,Region,Sites,Budget holder");
    expect(lines.some((l) => l.includes("PO-7781"))).toBe(true);

    const res = await importLeads(rep, {
      csv: `Company,Contact name,Region,Sites,Budget holder\n${TAG} Lusaka Grain,Ann,lusaka,12,Ann\n${TAG} Bad Row,Ann,Eastern,1,Ann\n`,
    });
    expect(res.imported).toBe(1);
    expect(res.skipped).toEqual([{ line: 3, errors: ["Region: Pick one of the Region choices."] }]);
    const grain = await org.db.lead.findFirstOrThrow({ where: { company: `${TAG} Lusaka Grain` } });
    expect(grain.customFields).toEqual({ region: "Lusaka", sites: 12, budget_holder: "Ann" });
  });

  it("accounts take values too, filter by them, and global search finds the text", async () => {
    const acc = await org.db.account.create({
      data: { name: `${TAG} Ndola Steel`, sector: "MINING", ownerId: rep.id },
    });
    await createCustomField(admin, { entity: "ACCOUNT", label: "Partner", type: "BOOLEAN" });
    await createCustomField(admin, { entity: "ACCOUNT", label: "ERP code", type: "TEXT" });
    await updateAccount(rep, acc.id, {
      name: acc.name,
      sector: "MINING",
      tier: "TIER2",
      lifecycle: "PROSPECT",
      sites: "1",
      "cf.partner": "yes",
      "cf.erp_code": "ZX-4471",
    });
    const yes = await listAccounts(rep, parseListParams({ "cf.partner": "yes", q: TAG }));
    expect(yes.rows.map((r) => r.id)).toEqual([acc.id]);
    const no = await listAccounts(rep, parseListParams({ "cf.partner": "no", q: TAG }));
    expect(no.rows).toEqual([]);
    const hits = await searchRecords(rep, "ZX-4471");
    expect(hits.map((h) => h.id)).toContain(acc.id);
  });
});

describe("deleting a field", () => {
  it("says how many records have a value, then clears them with the field; audited", async () => {
    const view = await listCustomFields(admin, "LEAD");
    const sites = view.fields.find((f) => f.key === "sites")!;
    expect(sites.used).toBe(2);
    expect(await deleteCustomField(admin, sites.id)).toEqual({ cleared: 2 });
    const leads = await org.db.lead.findMany({ where: { company: { startsWith: TAG } } });
    expect(leads.every((l) => !("sites" in (l.customFields as object)))).toBe(true);
    expect(
      await platformDb.auditLog.count({
        where: {
          organisationId: org.id,
          entity: "CustomFieldDef",
          entityId: sites.id,
          action: "DELETE",
        },
      }),
    ).toBe(1);
  });
});

describe("the plan limit", () => {
  it("Starter allows 10 fields across all record types", async () => {
    await platformDb.organisation.update({ where: { id: org.id }, data: { plan: "STARTER" } });
    const view = await listCustomFields(admin, "CONTACT");
    expect(view.limit).toBe(10);
    for (let i = view.total; i < 10; i++) {
      await createCustomField(admin, { entity: "CONTACT", label: `Extra ${i}`, type: "TEXT" });
    }
    const err = await caught(
      createCustomField(admin, { entity: "CONTACT", label: "One more", type: "TEXT" }),
    );
    expect(err.code).toBe("FORBIDDEN");
    expect(err.message).toContain("10 custom fields");
    await platformDb.organisation.update({ where: { id: org.id }, data: { plan: "ENTERPRISE" } });
  });
});
