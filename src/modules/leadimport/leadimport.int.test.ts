import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { SessionUser } from "@/lib/auth";
import { createFakeBrutus, errorReply } from "@/lib/fake-brutus";
import { readCardsReply } from "@/lib/llm";
import { createTestOrg, type TestOrg } from "@/test/tenant";

import { readImport, sendImport } from "./mutations";
import { listRecentImports } from "./queries";

// Lead capture, Imports, against a real database. A person drops a CSV, a PDF or a photo; Brutus
// (a fake transport, never the real one) reads the photo; each person is matched against the
// accounts, contacts and open leads; the picked people go to Suggested with the file as their
// evidence; the history lists what happened. Names and companies are fictional.
const TAG = `limp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const AT = new Date("2026-12-08T09:00:00.000Z");

let org: TestOrg;
let rep: SessionUser;
let viewer: SessionUser;

const bytes = (text: string) => new TextEncoder().encode(text);
const csvFile = (text: string) => ({
  name: "expo-visitors.csv",
  type: "text/csv",
  bytes: bytes(text),
});

const cardsBrutus = () =>
  createFakeBrutus({
    status: 200,
    body: {
      success: true,
      data: {
        contacts: [
          {
            firstName: "Grace",
            lastName: "Mwansa",
            email: `grace@${TAG}-water.zm`,
            phoneNumber: "+260 97 410 2201",
            customFields: { company: `${TAG} Chipata Water Trust`, jobTitle: "IT Officer" },
          },
          {
            firstName: "Bwalya",
            lastName: "Tembo",
            phoneNumber: "+260 96 410 2202",
            customFields: { company: `${TAG} Kafue Cement` },
          },
        ],
      },
    },
  });

beforeAll(async () => {
  org = await createTestOrg(TAG);
  rep = await org.user("rep", "REP");
  viewer = await org.user("viewer", "READONLY");
  const account = await org.db.account.create({
    data: { name: `${TAG} Zambezi Pharmacies`, sector: "RETAIL", ownerId: rep.id },
  });
  await org.db.contact.create({
    data: {
      accountId: account.id,
      firstName: "Lombe",
      lastName: "Chanda",
      email: `lombe@${TAG}-pharm.zm`,
    },
  });
  await org.db.lead.create({
    data: {
      company: `${TAG} Copperhill Logistics`,
      contactName: "Natasha Phiri",
      email: `natasha@${TAG}-copperhill.zm`,
      status: "NEW",
      ownerId: rep.id,
    },
  });
});

afterAll(async () => {
  await org?.remove();
});

describe("readCardsReply", () => {
  it("keeps every readable contact on the photo and drops the empty ones", () => {
    expect(
      readCardsReply({
        success: true,
        data: { contacts: [{ firstName: "Grace" }, {}, { phoneNumber: "+260 97 000 0000" }] },
      }),
    ).toEqual([{ firstName: "Grace" }, { phone: "+260 97 000 0000" }]);
  });
});

describe("readImport", () => {
  it("reads a CSV, matches each person, and keeps the import until it is sent", async () => {
    const read = await readImport(
      rep,
      csvFile(
        [
          "Name,Company,Email,Phone,Job title",
          `Lombe Chanda,${TAG} Zambezi Pharmacies,lombe@${TAG}-pharm.zm,,Head of Infrastructure`,
          `Natasha Phiri,${TAG} Copperhill Logistics,natasha@${TAG}-copperhill.zm,,Operations`,
          `Grace Mwansa,${TAG} Chipata Water Trust,grace@${TAG}-water.zm,+260 97 410 2201,IT Officer`,
          `Someone,${TAG} Kafue Cement,,,Sales`,
        ].join("\n"),
      ),
      { now: AT },
    );
    expect(read.kind).toBe("CSV");
    expect(read.fileName).toBe("expo-visitors.csv");
    expect(read.people.map((p) => [p.key, p.name, p.match])).toEqual([
      ["p1", "Lombe Chanda", "EXISTING_ACCOUNT"],
      ["p2", "Natasha Phiri", "EXISTING_LEAD"],
      ["p3", "Grace Mwansa", "NEW"],
      ["p4", "Someone", "UNCLEAR"],
    ]);
    expect(read.people[0]!.accountName).toBe(`${TAG} Zambezi Pharmacies`);

    const recent = await listRecentImports(rep);
    expect(recent[0]).toMatchObject({
      id: read.importId,
      fileName: "expo-visitors.csv",
      kind: "CSV",
      pending: true,
      summary: "4 people found, not sent yet",
    });
  });

  it("reads everyone on a photo through Brutus", async () => {
    const brutus = cardsBrutus();
    const read = await readImport(
      rep,
      { name: "cards.jpg", type: "image/jpeg", bytes: new Uint8Array([255, 216, 255, 1, 2]) },
      { brutus: brutus.deps },
    );
    expect(read.kind).toBe("IMAGE");
    expect(read.people.map((p) => [p.name, p.company, p.match])).toEqual([
      ["Grace Mwansa", `${TAG} Chipata Water Trust`, "NEW"],
      ["Bwalya Tembo", `${TAG} Kafue Cement`, "NEW"],
    ]);
    expect(brutus.calls).toHaveLength(1);
    const sent = brutus.calls[0] as unknown as { images: string[] };
    expect(sent.images[0]).toMatch(/^data:image\/jpeg;base64,/);
  });

  it("says Brutus could not read the file when Brutus fails, and saves nothing", async () => {
    const before = await org.db.leadImport.count();
    const brutus = createFakeBrutus(errorReply(503));
    await expect(
      readImport(
        rep,
        { name: "blurry.png", type: "image/png", bytes: new Uint8Array([1, 2, 3]) },
        { brutus: brutus.deps },
      ),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringContaining("Brutus could not read"),
    });
    await expect(
      readImport(
        rep,
        { name: "blurry.png", type: "image/png", bytes: new Uint8Array([1, 2, 3]) },
        { brutus: { env: { url: undefined, apiKey: undefined } } },
      ),
    ).rejects.toMatchObject({ message: expect.stringContaining("Brutus could not read") });
    expect(await org.db.leadImport.count()).toBe(before);
  });

  it("reads the people in a PDF's text", async () => {
    const read = await readImport(
      rep,
      { name: "shortlist.pdf", type: "application/pdf", bytes: new Uint8Array([37, 80, 68, 70]) },
      {
        pdfText: async () =>
          `Shortlist\n\nMutale Kasonde\nChief Technology Officer\n${TAG} Riverside General Hospital\nmutale@${TAG}-riverside.zm`,
      },
    );
    expect(read.kind).toBe("PDF");
    expect(read.people).toEqual([
      expect.objectContaining({
        name: "Mutale Kasonde",
        role: "Chief Technology Officer",
        company: `${TAG} Riverside General Hospital`,
        email: `mutale@${TAG}-riverside.zm`,
        match: "NEW",
      }),
    ]);
  });

  it("refuses a file of another type, one with nobody in it, and a viewer", async () => {
    await expect(
      readImport(rep, { name: "notes.docx", type: "", bytes: bytes("x") }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(readImport(rep, csvFile("Colour,Size\nRed,XL"))).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringContaining("No people"),
    });
    await expect(readImport(viewer, csvFile("Name,Email\nA,a@b.zm"))).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});

describe("sendImport", () => {
  it("sends the picked people to Suggested with the file as evidence, once", async () => {
    const brutus = cardsBrutus();
    const read = await readImport(
      rep,
      { name: "expo-cards.jpg", type: "image/jpeg", bytes: new Uint8Array([255, 216, 9]) },
      { brutus: brutus.deps },
    );
    const result = await sendImport(
      rep,
      { importId: read.importId, keys: ["p1", "p2"] },
      { now: AT },
    );
    expect(result).toEqual({ sent: 2, skipped: 0 });

    const leads = await org.db.lead.findMany({
      where: { company: { in: [`${TAG} Chipata Water Trust`, `${TAG} Kafue Cement`] } },
      include: { evidence: true },
      orderBy: { company: "asc" },
    });
    expect(leads).toHaveLength(2);
    for (const lead of leads) {
      expect(lead).toMatchObject({
        status: "SUGGESTED",
        channel: "IMPORT",
        sourceKey: "csv-import",
      });
      expect(lead.evidence[0]).toMatchObject({ title: "expo-cards.jpg" });
    }
    expect(leads[0]!.evidence[0]!.snippet).toContain("Grace Mwansa");

    const recent = await listRecentImports(rep);
    expect(recent.find((r) => r.id === read.importId)).toMatchObject({
      pending: false,
      summary: "2 sent to Suggested",
    });
    await expect(sendImport(rep, { importId: read.importId, keys: ["p1"] })).rejects.toMatchObject({
      code: "VALIDATION",
      message: expect.stringContaining("already"),
    });
  });

  it("counts a known contact and a key that is not in the file as not sent", async () => {
    const read = await readImport(
      rep,
      csvFile(`Name,Company,Email\nLombe Chanda,${TAG} Zambezi Pharmacies,lombe@${TAG}-pharm.zm`),
    );
    const result = await sendImport(rep, { importId: read.importId, keys: ["p1", "p9"] });
    expect(result).toEqual({ sent: 0, skipped: 2 });
    const recent = await listRecentImports(rep);
    expect(recent.find((r) => r.id === read.importId)!.summary).toBe(
      "1 already a contact, 1 skipped",
    );
  });

  it("refuses an import of another organisation, and a viewer", async () => {
    const other = await createTestOrg(`${TAG}x`);
    try {
      const otherRep = await other.user("rep", "REP");
      const read = await readImport(otherRep, csvFile("Name,Email\nGrace Mwansa,g@b.zm"));
      await expect(
        sendImport(rep, { importId: read.importId, keys: ["p1"] }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect((await listRecentImports(rep)).some((r) => r.id === read.importId)).toBe(false);
    } finally {
      await other.remove();
    }
    await expect(sendImport(viewer, { importId: "x", keys: ["p1"] })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});
