import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import type { AppError } from "@/lib/errors";
import { smsContact } from "@/modules/integrations/mutations";
import { ensureCatalogue } from "@/test/catalogue";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import {
  addStarterTemplates,
  createTemplate,
  deleteTemplate,
  setTemplateActive,
  updateTemplate,
} from "./mutations";
import { listComposerTemplates, listTemplates, resolveTemplate } from "./queries";
import { STARTER_TEMPLATES } from "./service";

// E14-04 against a real database: managing templates, what a composer is offered, and a
// template filled in for a contact, a lead and a deal.
const TAG = `tp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let org: TestOrg;
let admin: SessionUser;
let manager: SessionUser;
let rep: SessionUser;
let outsider: SessionUser;
let readonly: SessionUser;
let accountId: string;
let contactId: string;
let bareContactId: string;
let oppId: string;
let leadId: string;
let productName: string;

const caught = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as AppError;
const input = (over: Record<string, string> = {}) => ({
  name: `${TAG} Hello`,
  channel: "SMS",
  subject: "",
  body: "Hi {{contact_first_name}} at {{company}}, {{owner_name}} here.",
  stageKey: "",
  ...over,
});
const audits = (entityId: string) => org.db.auditLog.findMany({ where: { entityId } });

beforeAll(async () => {
  org = await createTestOrg(TAG);
  admin = await org.user("adm", "ADMIN");
  manager = await org.user("mgr", "MANAGER");
  rep = await org.user("rep", "REP", `${TAG}-a`);
  outsider = await org.user("out", "REP", `${TAG}-b`);
  readonly = await org.user("ro", "READONLY");
  await ensureCatalogue(org.db);
  const product = await org.db.product.findFirstOrThrow({ orderBy: { code: "asc" } });
  productName = product.name;
  accountId = (
    await org.db.account.create({
      data: { name: `${TAG} Kafue Foods`, sector: "RETAIL", ownerId: rep.id },
    })
  ).id;
  contactId = (
    await org.db.contact.create({
      data: { accountId, firstName: "Ruth", lastName: "Phiri", phone: "+260971234567" },
    })
  ).id;
  oppId = (
    await org.db.opportunity.create({
      data: {
        name: `${TAG} Fibre`,
        accountId,
        ownerId: rep.id,
        amount: 12_000_000,
        stage: "NEGOTIATE",
        productCodes: [product.code],
        closeDate: new Date("2030-01-31"),
      },
    })
  ).id;
  const bare = await org.db.account.create({
    data: { name: `${TAG} Bare Ltd`, sector: "RETAIL", ownerId: rep.id },
  });
  bareContactId = (
    await org.db.contact.create({
      data: { accountId: bare.id, firstName: "Chanda", lastName: "Mumba" },
    })
  ).id;
  leadId = (
    await org.db.lead.create({
      data: { company: `${TAG} Lumwana Stores`, contactName: "Mutale Bwalya", ownerId: rep.id },
    })
  ).id;
});

afterAll(() => org.remove());

describe("managing templates", () => {
  it("lets a manager and an admin create one, audited, and lists it", async () => {
    const sms = await createTemplate(manager, input());
    expect(sms).toMatchObject({
      name: `${TAG} Hello`,
      channel: "SMS",
      subject: null,
      active: true,
    });
    const email = await createTemplate(
      admin,
      input({ name: `${TAG} Mail`, channel: "EMAIL", subject: "For {{company}}", body: "Hello" }),
    );
    expect(email.subject).toBe("For {{company}}");
    const log = await audits(sms.id);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      entity: "MessageTemplate",
      action: "CREATE",
      actorId: manager.id,
    });
    const names = (await listTemplates(manager)).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining([`${TAG} Hello`, `${TAG} Mail`]));
  });

  it("refuses a rep and a read-only user writes; only a read-only user the list", async () => {
    // Since #213 anyone who can message (reps included) reads the library to send from it.
    for (const user of [rep, readonly]) {
      expect((await caught(createTemplate(user, input({ name: `${TAG} Nope` })))).code).toBe(
        "FORBIDDEN",
      );
    }
    expect(Array.isArray(await listTemplates(rep))).toBe(true);
    expect((await caught(listTemplates(readonly))).code).toBe("FORBIDDEN");
    expect(await org.db.messageTemplate.count({ where: { name: `${TAG} Nope` } })).toBe(0);
  });

  it("refuses a blank form, an email with no subject, an unknown field and a name in use", async () => {
    const blank = await caught(createTemplate(manager, { name: "", channel: "SMS", body: "" }));
    expect(blank.code).toBe("VALIDATION");
    expect(blank.fields).toMatchObject({ name: expect.any(String), body: expect.any(String) });
    const noSubject = await caught(
      createTemplate(manager, input({ name: `${TAG} M2`, channel: "EMAIL" })),
    );
    expect(noSubject.fields?.subject).toBe("Give the email a subject.");
    const unknown = await caught(
      createTemplate(manager, input({ name: `${TAG} U`, body: "Hi {{nickname}}" })),
    );
    expect(unknown.fields?.body).toContain("{{nickname}}");
    const taken = await caught(createTemplate(manager, input({ name: `${TAG} HELLO` })));
    expect(taken.fields?.name).toBe("Another template already has this name.");
  });

  it("edits, switches off and on, and deletes, each audited", async () => {
    const t = await createTemplate(manager, input({ name: `${TAG} Edit me` }));
    const edited = await updateTemplate(
      admin,
      t.id,
      input({ name: `${TAG} Edited`, body: "New text", stageKey: "NEGOTIATE" }),
    );
    expect(edited).toMatchObject({
      name: `${TAG} Edited`,
      body: "New text",
      stageKey: "NEGOTIATE",
    });
    // Saving under its own name is not a clash.
    await updateTemplate(admin, t.id, input({ name: `${TAG} Edited`, body: "Newer text" }));
    expect((await setTemplateActive(manager, t.id, false)).active).toBe(false);
    expect((await setTemplateActive(manager, t.id, true)).active).toBe(true);
    expect((await caught(setTemplateActive(rep, t.id, false))).code).toBe("FORBIDDEN");
    await deleteTemplate(manager, t.id);
    expect(await org.db.messageTemplate.findUnique({ where: { id: t.id } })).toBeNull();
    const actions = (await audits(t.id)).map((a) => a.action);
    expect(actions.filter((a) => a === "UPDATE")).toHaveLength(4);
    expect(actions).toContain("CREATE");
    expect(actions).toContain("DELETE");
    expect((await caught(deleteTemplate(manager, t.id))).code).toBe("NOT_FOUND");
  });

  it("adds the nine starter templates once", async () => {
    const mine = await createTestOrg(`${TAG}s`);
    try {
      const boss = await mine.user("boss", "MANAGER");
      expect(await addStarterTemplates(boss)).toBe(STARTER_TEMPLATES.length);
      expect(await addStarterTemplates(boss)).toBe(0);
      const rows = await mine.db.messageTemplate.findMany();
      expect(rows).toHaveLength(9);
      for (const channel of ["SMS", "EMAIL", "WHATSAPP"]) {
        expect(rows.filter((r) => r.channel === channel)).toHaveLength(3);
      }
      const helper = await mine.user("rep", "REP");
      expect((await caught(addStarterTemplates(helper))).code).toBe("FORBIDDEN");
    } finally {
      await mine.remove();
    }
  });
});

describe("what a composer is offered", () => {
  it("lists the channel's active templates, the record's stage first, to a rep", async () => {
    const any = await createTemplate(manager, input({ name: `${TAG} Any` }));
    const nego = await createTemplate(
      manager,
      input({ name: `${TAG} Zed negotiate`, stageKey: "NEGOTIATE" }),
    );
    const propose = await createTemplate(
      manager,
      input({ name: `${TAG} Propose only`, stageKey: "PROPOSE" }),
    );
    const off = await createTemplate(manager, input({ name: `${TAG} Off` }));
    await setTemplateActive(manager, off.id, false);

    const plain = (await listComposerTemplates(rep, { channel: "SMS" })).map((t) => t.id);
    expect(plain).toContain(any.id);
    expect(plain).not.toContain(nego.id);
    expect(plain).not.toContain(off.id);

    const staged = (
      await listComposerTemplates(rep, { channel: "SMS", stageKey: "NEGOTIATE" })
    ).map((t) => t.id);
    expect(staged[0]).toBe(nego.id);
    expect(staged).toContain(any.id);
    expect(staged).not.toContain(propose.id);

    const mail = await listComposerTemplates(rep, { channel: "EMAIL" });
    expect(mail.every((t) => t.channel === "EMAIL")).toBe(true);
    expect((await caught(listComposerTemplates(readonly, { channel: "SMS" }))).code).toBe(
      "FORBIDDEN",
    );
  });
});

describe("a template filled in for a record", () => {
  let fullId: string;
  beforeAll(async () => {
    fullId = (
      await createTemplate(
        manager,
        input({
          name: `${TAG} Full`,
          body: "Hi {{contact_first_name}} at {{company}}: {{product}} for {{deal_amount}}. {{owner_name}}",
        }),
      )
    ).id;
  });

  it("fills a contact's fields from its account, its owner and its newest open deal", async () => {
    const out = await resolveTemplate(rep, fullId, { type: "contact", id: contactId });
    expect(out.missing).toEqual([]);
    expect(out.body).toContain(`Hi Ruth at ${TAG} Kafue Foods: ${productName} for K120,000.`);
    expect(out.body).not.toContain("{{");
    expect(out.body.endsWith(rep.name)).toBe(true);
  });

  it("names the fields a record has no value for and keeps their placeholders", async () => {
    const out = await resolveTemplate(rep, fullId, { type: "contact", id: bareContactId });
    expect(out.missing.map((m) => m.label)).toEqual(["Product", "Deal amount"]);
    expect(out.body).toContain("Hi Chanda at");
    expect(out.body).toContain("{{product}} for {{deal_amount}}");
  });

  it("fills a lead from its contact name and owner, and a deal from its account", async () => {
    const lead = await resolveTemplate(rep, fullId, { type: "lead", id: leadId });
    expect(lead.body).toContain(`Hi Mutale at ${TAG} Lumwana Stores`);
    expect(lead.missing.map((m) => m.key)).toEqual(["product", "deal_amount"]);
    const deal = await resolveTemplate(rep, fullId, { type: "opportunity", id: oppId });
    expect(deal.missing).toEqual([]);
    expect(deal.body).toContain(`${productName} for K120,000`);
  });

  it("merges the subject of an email too", async () => {
    const mail = await createTemplate(
      manager,
      input({
        name: `${TAG} Mail merge`,
        channel: "EMAIL",
        subject: "{{product}} for {{company}}",
        body: "Book here: {{meeting_link}}",
      }),
    );
    const out = await resolveTemplate(rep, mail.id, { type: "contact", id: bareContactId });
    expect(out.subject).toBe(`{{product}} for ${TAG} Bare Ltd`);
    expect(out.missing.map((m) => m.key)).toEqual(["product", "meeting_link"]);
  });

  it("is closed to a record the user cannot see, a switched-off template and read-only roles", async () => {
    expect(
      (await caught(resolveTemplate(outsider, fullId, { type: "contact", id: contactId }))).code,
    ).toBe("NOT_FOUND");
    expect(
      (await caught(resolveTemplate(readonly, fullId, { type: "contact", id: contactId }))).code,
    ).toBe("FORBIDDEN");
    await setTemplateActive(manager, fullId, false);
    expect(
      (await caught(resolveTemplate(rep, fullId, { type: "contact", id: contactId }))).code,
    ).toBe("NOT_FOUND");
    await setTemplateActive(manager, fullId, true);
  });
});

describe("sending", () => {
  it("holds an SMS that still has a placeholder and names the field, sending nothing", async () => {
    const before = await org.db.engagementEvent.count({ where: { contactId } });
    const err = await caught(
      smsContact(rep, contactId, { message: "Hi Ruth, the {{product}} quote is ready." }),
    );
    expect(err.code).toBe("VALIDATION");
    expect(err.fields?.message).toBe("Fill in Product before sending.");
    expect(await org.db.engagementEvent.count({ where: { contactId } })).toBe(before);
    expect(await org.db.integrationLog.count()).toBe(0);
  });
});
