import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import type { AppError } from "@/lib/errors";
import { kitFor } from "@/modules/industry/kits";
import { smsContact } from "@/modules/integrations/mutations";
import { ensureCatalogue } from "@/test/catalogue";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { addCampaignTemplates } from "./library";
import {
  addStarterSet,
  addStarterTemplates,
  createTemplate,
  deleteTemplate,
  restoreTemplate,
  setTemplateActive,
  updateTemplate,
} from "./mutations";
import {
  listComposerTemplates,
  listTemplateLibrary,
  listTemplates,
  previewPeople,
  resolveTemplate,
} from "./queries";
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
    expect(taken.fields?.name).toBe("Another SMS template is called this.");
  });

  it("keeps names unique per channel, so the channel stays out of the name", async () => {
    // The SMS "Hello" exists (first test); a WhatsApp and an email "Hello" may sit beside it.
    const wa = await createTemplate(manager, input({ name: `${TAG} Hello`, channel: "WHATSAPP" }));
    expect(wa).toMatchObject({ name: `${TAG} Hello`, channel: "WHATSAPP" });
    const again = await caught(
      createTemplate(manager, input({ name: `${TAG} hello`, channel: "WHATSAPP" })),
    );
    expect(again.fields?.name).toBe("Another WhatsApp template is called this.");
    // Renaming into a name taken on the same channel is refused too.
    const other = await createTemplate(
      manager,
      input({ name: `${TAG} Other`, channel: "WHATSAPP" }),
    );
    const renamed = await caught(
      updateTemplate(manager, other.id, input({ name: `${TAG} Hello`, channel: "WHATSAPP" })),
    );
    expect(renamed.fields?.name).toBe("Another WhatsApp template is called this.");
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

  it("counts a starter kept under its old prefixed name, and names new ones without it", async () => {
    const mine = await createTestOrg(`${TAG}p`);
    try {
      const boss = await mine.user("boss", "MANAGER");
      await mine.db.messageTemplate.create({
        data: { name: "SMS: first hello", channel: "SMS", body: "Hi {{contact_first_name}}" },
      });
      expect(await addStarterTemplates(boss)).toBe(STARTER_TEMPLATES.length - 1);
      const sms = await mine.db.messageTemplate.findMany({
        where: { channel: "SMS" },
        orderBy: { name: "asc" },
      });
      expect(sms.map((t) => t.name)).toEqual(["Follow up", "Quote sent", "SMS: first hello"]);
      // The SMS one is kept under its old name; WhatsApp gets its own (email has no first hello).
      const hellos = await mine.db.messageTemplate.findMany({
        where: { name: "First hello" },
        select: { channel: true },
      });
      expect(hellos.map((t) => t.channel)).toEqual(["WHATSAPP"]);
    } finally {
      await mine.remove();
    }
  });
});

describe("the starter set in the organisation's words", () => {
  it("adds a school its own pack's templates, and a business the general set", async () => {
    const school = await createTestOrg(`${TAG}k`);
    const business = await createTestOrg(`${TAG}b`);
    try {
      await db.organisation.update({ where: { id: school.id }, data: { industryPack: "school" } });
      const head = await school.user("head", "ADMIN");
      const kit = kitFor("school").templates;
      expect(await addStarterSet(head)).toBe(kit.length);
      expect(await addStarterSet(head)).toBe(0);
      const names = (await school.db.messageTemplate.findMany()).map((t) => t.name).sort();
      expect(names).toEqual(kit.map((t) => t.name).sort());
      expect(names.some((n) => /^(SMS|Email|WhatsApp):/.test(n))).toBe(false);
      const boss = await business.user("boss", "MANAGER");
      expect(await addStarterSet(boss)).toBe(STARTER_TEMPLATES.length);
      const rep2 = await business.user("rep", "REP");
      expect((await caught(addStarterSet(rep2))).code).toBe("FORBIDDEN");
    } finally {
      await school.remove();
      await business.remove();
    }
  });
});

describe("the library page", () => {
  it("lists where each template is used, who wrote it and who changed it last", async () => {
    const t = await createTemplate(manager, input({ name: `${TAG} Used` }));
    const spare = await createTemplate(manager, input({ name: `${TAG} Spare` }));
    await updateTemplate(admin, t.id, input({ name: `${TAG} Used`, body: "Changed {{company}}" }));
    const sequence = await org.db.sequence.create({ data: { name: `${TAG} Welcome` } });
    await org.db.sequenceStep.create({
      data: { sequenceId: sequence.id, order: 1, action: "SEND_TEMPLATE", templateId: t.id },
    });
    await org.db.sequenceStep.create({
      data: {
        sequenceId: sequence.id,
        order: 2,
        action: "SEND_TEMPLATE",
        variants: [
          { key: "A", templateId: spare.id },
          { key: "B", templateId: t.id },
        ],
      },
    });
    const campaign = await org.db.campaign.create({
      data: { name: `${TAG} November`, channel: "SMS", templateId: t.id, createdById: manager.id },
    });
    const rows = await listTemplateLibrary(rep);
    const used = rows.find((r) => r.id === t.id)!;
    expect(used.used).toEqual([
      { kind: "SEQUENCE", id: sequence.id, name: `${TAG} Welcome`, step: 2 },
      {
        kind: "CAMPAIGN",
        id: campaign.id,
        name: `${TAG} November`,
        at: campaign.createdAt.toISOString(),
      },
    ]);
    expect(used.writer).toEqual({ name: manager.name, role: "Manager" });
    expect(used.changedBy).toBe(admin.name);
    expect(used.stats).toEqual({ sent: 0, replied: 0 });
    const other = rows.find((r) => r.id === spare.id)!;
    expect(other.used).toEqual([
      { kind: "SEQUENCE", id: sequence.id, name: `${TAG} Welcome`, step: 3 },
    ]);
    expect(other.changedBy).toBe(manager.name);
    expect((await caught(listTemplateLibrary(readonly))).code).toBe("FORBIDDEN");
  });

  it("deletes a template and brings it back with Undo, its sequence step relinked", async () => {
    const t = await createTemplate(
      manager,
      // PROPOSE, so it is not offered with the NEGOTIATE templates the composer test counts.
      input({ name: `${TAG} Undo me`, stageKey: "PROPOSE" }),
    );
    const sequence = await org.db.sequence.create({ data: { name: `${TAG} Undo seq` } });
    const step = await org.db.sequenceStep.create({
      data: { sequenceId: sequence.id, order: 1, action: "SEND_TEMPLATE", templateId: t.id },
    });
    await deleteTemplate(manager, t.id);
    expect(
      (await org.db.sequenceStep.findUniqueOrThrow({ where: { id: step.id } })).templateId,
    ).toBeNull();
    expect((await caught(restoreTemplate(rep, t.id))).code).toBe("FORBIDDEN");
    const back = await restoreTemplate(manager, t.id);
    expect(back).toMatchObject({ id: t.id, name: `${TAG} Undo me`, stageKey: "PROPOSE" });
    expect(
      (await org.db.sequenceStep.findUniqueOrThrow({ where: { id: step.id } })).templateId,
    ).toBe(t.id);
    expect((await audits(t.id)).map((a) => a.action)).toEqual(
      expect.arrayContaining(["CREATE", "DELETE"]),
    );
    expect((await caught(restoreTemplate(manager, t.id))).code).toBe("CONFLICT");
  });

  it("will not bring a template back over a name taken meanwhile, or one never deleted", async () => {
    const t = await createTemplate(manager, input({ name: `${TAG} Taken back` }));
    await deleteTemplate(manager, t.id);
    await createTemplate(manager, input({ name: `${TAG} Taken back` }));
    expect((await caught(restoreTemplate(manager, t.id))).fields?.name).toBe(
      "Another SMS template is called this.",
    );
    expect((await caught(restoreTemplate(manager, "nothing-here"))).code).toBe("NOT_FOUND");
  });

  it("adds the picked campaigns' templates on the picked channels, once", async () => {
    const mine = await createTestOrg(`${TAG}c`);
    try {
      const boss = await mine.user("boss", "MANAGER");
      // Added before names were unique per channel: it counts as the email one.
      await mine.db.messageTemplate.create({
        data: {
          name: "Introduce yourself to new leads (Email)",
          channel: "EMAIL",
          subject: "Hello",
          body: "Hello",
        },
      });
      const pick = { keys: ["new_leads", "renewals"], channels: ["SMS", "EMAIL"] };
      expect(await addCampaignTemplates(boss, pick)).toBe(3);
      expect(await addCampaignTemplates(boss, pick)).toBe(0);
      const rows = await mine.db.messageTemplate.findMany({
        orderBy: [{ name: "asc" }, { channel: "asc" }],
      });
      expect(rows.map((r) => `${r.channel} ${r.name} ${r.purpose}`)).toEqual([
        "SMS Introduce yourself to new leads new_leads",
        "EMAIL Introduce yourself to new leads (Email) null",
        "SMS Upcoming renewals renewals",
        "EMAIL Upcoming renewals renewals",
      ]);
      expect((await caught(addCampaignTemplates(boss, { keys: [], channels: ["SMS"] }))).code).toBe(
        "VALIDATION",
      );
      expect(
        (await caught(addCampaignTemplates(boss, { keys: ["nonsense"], channels: ["SMS"] }))).code,
      ).toBe("VALIDATION");
      const helper = await mine.user("rep", "REP");
      expect((await caught(addCampaignTemplates(helper, pick))).code).toBe("FORBIDDEN");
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

  it("fills the sender with the person writing and the deal name from the deal", async () => {
    const t = await createTemplate(
      manager,
      input({ name: `${TAG} Sender`, body: "About {{deal_name}}, from {{sender_name}}." }),
    );
    const out = await resolveTemplate(rep, t.id, { type: "opportunity", id: oppId });
    expect(out.missing).toEqual([]);
    expect(out.body).toBe(`About ${TAG} Fibre, from ${rep.name}.`);
    const viaContact = await resolveTemplate(rep, t.id, { type: "contact", id: contactId });
    expect(viaContact.body).toBe(`About ${TAG} Fibre, from ${rep.name}.`);
  });

  it("previews for the newest open deal, lead and contact the user may see", async () => {
    const people = await previewPeople(rep);
    expect(people.map((p) => p.kind)).toEqual(["opportunity", "lead", "contact"]);
    const deal = people[0]!;
    expect(deal).toMatchObject({ key: `opportunity:${oppId}`, stageKey: "NEGOTIATE" });
    expect(deal.values).toMatchObject({ dealName: `${TAG} Fibre`, senderName: rep.name });
    expect(people[1]).toMatchObject({ key: `lead:${leadId}`, name: "Mutale Bwalya" });
    expect(people[1]!.values.contactFirstName).toBe("Mutale");
    // Nothing of another team's: the outsider sees none of these records.
    const theirs = await previewPeople(outsider);
    expect(theirs.map((p) => p.key)).not.toContain(`opportunity:${oppId}`);
    expect((await caught(previewPeople(readonly))).code).toBe("FORBIDDEN");
  });

  it("previews an example person in an organisation with no records yet", async () => {
    const empty = await createTestOrg(`${TAG}e`);
    try {
      const boss = await empty.user("boss", "MANAGER");
      const people = await previewPeople(boss);
      expect(people).toHaveLength(1);
      expect(people[0]).toMatchObject({ key: "example", kind: "example" });
      expect(people[0]!.values).toMatchObject({ contactFirstName: "Chipo", senderName: boss.name });
    } finally {
      await empty.remove();
    }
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
