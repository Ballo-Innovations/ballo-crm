// leadimport module - reading a dropped file and sending the people picked from it to Suggested
// (Lead capture, Imports). Takes the signed-in user explicitly so it can be tested against a
// real database. Brutus reads photos; a CSV and a PDF's text are read by the rules in service.ts.

import "server-only";

import { LeadChannel } from "@prisma/client";
import { z } from "zod";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import type { ExtractionDeps } from "@/lib/extraction-client";
import { readBusinessCards } from "@/lib/llm";
import { assertCan } from "@/lib/rbac";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { parseCsv } from "@/modules/csv/service";
import { pdfToText } from "@/modules/integrations/web/pdf";
import { JOINABLE_STATUSES } from "@/modules/leadgen/store";
import { companySearchWord } from "@/modules/leadgen/service";
import { ingestLead } from "@/modules/pipeline/intake/handler";

import {
  IMAGE_MIME,
  checkImportFile,
  matchPerson,
  peopleFromCards,
  peopleFromCsv,
  peopleFromText,
  phoneKey,
  type MatchIndex,
} from "./service";
import {
  sendImportSchema,
  type ImportKind,
  type ImportRead,
  type ImportSent,
  type ReadPerson,
} from "./types";

/** The lead source imports arrive through: review-first, so every person waits in Suggested. */
export const IMPORT_SOURCE_KEY = "csv-import";

export type ReadDeps = {
  /** Tests pass a fake Brutus (`createFakeBrutus(...).deps`); nothing else should. */
  brutus?: Partial<ExtractionDeps>;
  /** Tests pass the text of their PDF. */
  pdfText?: (bytes: Uint8Array) => Promise<string>;
  now?: Date;
};

export type ImportFile = { name: string; type?: string | null; bytes: Uint8Array };

const BRUTUS_FAILED =
  "Brutus could not read this file. Try a sharper photo, or a CSV with a Name, Company, Email and Phone column.";

const readPersonSchema = z.object({
  key: z.string(),
  name: z.string().nullable(),
  role: z.string().nullable(),
  company: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
});
const storedPeopleSchema = z.array(readPersonSchema);

function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  return (
    base
      .replace(/[^\w .()-]+/g, "")
      .trim()
      .slice(0, 120) || "file"
  );
}

async function peopleIn(
  organisationId: string,
  kind: ImportKind,
  file: ImportFile,
  deps: ReadDeps,
): Promise<ReadPerson[]> {
  if (kind === "CSV") {
    const people = peopleFromCsv(parseCsv(new TextDecoder().decode(file.bytes)));
    if (!people.length) {
      throw new AppError(
        "VALIDATION",
        "No people were found. The first row should name the columns, such as Name, Company, Email and Phone.",
      );
    }
    return people;
  }
  if (kind === "PDF") {
    let text: string;
    try {
      text = await (deps.pdfText ?? pdfToText)(file.bytes);
    } catch {
      throw new AppError(
        "VALIDATION",
        "This PDF could not be read. Is it a scan? Try a photo of it.",
      );
    }
    const people = peopleFromText(text);
    if (!people.length) {
      throw new AppError(
        "VALIDATION",
        "No people with an email or phone number were found in this PDF.",
      );
    }
    return people;
  }
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  const mime = IMAGE_MIME[ext] ?? (file.type?.startsWith("image/") ? file.type : "image/jpeg");
  const image = `data:${mime};base64,${Buffer.from(file.bytes).toString("base64")}`;
  const cards = await readBusinessCards(organisationId, image, deps.brutus);
  if (!cards) throw new AppError("VALIDATION", BRUTUS_FAILED);
  const people = peopleFromCards(cards);
  if (!people.length) {
    throw new AppError(
      "VALIDATION",
      "Brutus found nobody on this photo. Try a sharper photo with the names in view.",
    );
  }
  return people;
}

/** What the CRM already holds about these people: contacts, accounts and open leads. */
async function matchIndex(db: TenantDb, people: readonly ReadPerson[]): Promise<MatchIndex> {
  const emails = [...new Set(people.flatMap((p) => (p.email ? [p.email] : [])))];
  const tails = [
    ...new Set(people.flatMap((p) => (phoneKey(p.phone) ? [phoneKey(p.phone)!.slice(-4)] : []))),
  ];
  const words = [
    ...new Set(people.flatMap((p) => (p.company ? [companySearchWord(p.company)] : []))),
  ].filter((w): w is string => Boolean(w));
  const reach = [
    ...emails.map((e) => ({ email: { equals: e, mode: "insensitive" as const } })),
    ...tails.map((t) => ({ phone: { endsWith: t } })),
  ];
  const named = words.map((w) => ({ contains: w, mode: "insensitive" as const }));
  const [contacts, accounts, leads] = await Promise.all([
    reach.length
      ? db.contact.findMany({
          where: { OR: reach },
          select: { email: true, phone: true, account: { select: { name: true } } },
          take: 500,
        })
      : [],
    named.length
      ? db.account.findMany({
          where: { OR: named.map((name) => ({ name })) },
          select: { name: true },
          take: 500,
        })
      : [],
    reach.length || named.length
      ? db.lead.findMany({
          where: {
            status: { in: [...JOINABLE_STATUSES] },
            OR: [...reach, ...named.map((company) => ({ company }))],
          },
          select: { email: true, phone: true, company: true },
          take: 500,
        })
      : [],
  ]);
  return {
    accounts,
    contacts: contacts.map((c) => ({
      email: c.email,
      phone: c.phone,
      accountName: c.account.name,
    })),
    leads,
  };
}

/**
 * Reads one dropped file (a CSV, a PDF, or a photo of business cards or a sign-in sheet) and
 * keeps who was found on a `LeadImport` until the person sends the ones they pick. Each person
 * says how they match the CRM. Brutus failing is a clear message, never a throw of its error.
 */
export async function readImport(
  user: SessionUser | null,
  file: ImportFile,
  deps: ReadDeps = {},
): Promise<ImportRead> {
  const actor = assertCan(user, "records.edit");
  const check = checkImportFile({ name: file.name, size: file.bytes.length, type: file.type });
  if (!check.ok) throw new AppError("VALIDATION", check.reason);
  const fileName = cleanFileName(file.name);
  const read = await peopleIn(actor.organisationId, check.kind, file, deps);
  const db = tenantDb(actor.organisationId);
  const index = await matchIndex(db, read);
  const people = read.map((p) => ({ ...p, ...matchPerson(p, index) }));
  const saved = await withAudit(
    {
      actor,
      entity: "LeadImport",
      entityId: (r: { id: string }) => r.id,
      action: "CREATE",
      after: { fileName, kind: check.kind, people: read.length },
    },
    () =>
      db.leadImport.create({
        data: {
          fileName,
          kind: check.kind,
          people: read,
          createdById: actor.id,
          ...(deps.now ? { createdAt: deps.now } : {}),
        },
        select: { id: true },
      }),
  );
  return { importId: saved.id, fileName, kind: check.kind, people };
}

/** What the evidence quotes: the person as they were read from the file. */
function readAs(p: ReadPerson): string {
  return [p.name, p.role, p.company, p.email, p.phone].filter(Boolean).join(", ");
}

/**
 * Sends the people picked from a read file to Suggested, through the lead intake as the
 * review-first import source, each with the file as evidence. A file is sent once. People the
 * CRM already holds are added to their open lead or logged on their account by the intake.
 */
export async function sendImport(
  user: SessionUser | null,
  raw: unknown,
  deps: { now?: Date } = {},
): Promise<ImportSent> {
  const actor = assertCan(user, "records.edit");
  const { importId, keys } = parseInput(sendImportSchema, raw);
  const db = tenantDb(actor.organisationId);
  const row = await db.leadImport.findFirst({ where: { id: importId } });
  if (!row) throw new AppError("NOT_FOUND", "That import is not available.");
  if (row.sentAt) throw new AppError("VALIDATION", "This file was already sent to Suggested.");
  const stored = storedPeopleSchema.safeParse(row.people);
  const people = stored.success ? stored.data : [];
  const wanted = new Set(keys);
  const picked = people.filter((p) => wanted.has(p.key));
  const now = deps.now ?? new Date();

  const counts = {
    suggested: 0,
    merged: 0,
    duplicate: 0,
    existing: 0,
    skipped: keys.length - picked.length,
  };
  for (const p of picked) {
    const outcome = await ingestLead(
      {
        channel: LeadChannel.IMPORT,
        sourceKey: IMPORT_SOURCE_KEY,
        channelRef: `import:${row.id}:${p.key}`,
        contactName: p.name,
        company: p.company,
        email: p.email,
        phone: p.phone,
        message: p.role ? `${p.role}. From ${row.fileName}.` : `From ${row.fileName}.`,
        campaign: row.fileName,
        source: `Import: ${row.fileName}`,
        evidence: [{ title: row.fileName, snippet: readAs(p), kind: "PAGE", capturedAt: now }],
        raw: { importId: row.id, key: p.key },
      },
      { actor, now },
    );
    if (outcome.kind === "CREATED") counts.suggested += 1;
    else if (outcome.kind === "MERGED") counts.merged += 1;
    else if (outcome.kind === "DUPLICATE") counts.duplicate += 1;
    else if (outcome.kind === "EXISTING_CONTACT") counts.existing += 1;
    else counts.skipped += 1;
  }

  await withAudit(
    {
      actor,
      entity: "LeadImport",
      entityId: row.id,
      action: "UPDATE",
      after: { sentAt: now, ...counts },
    },
    () => db.leadImport.update({ where: { id: row.id }, data: { sentAt: now, ...counts } }),
  );
  const sent = counts.suggested + counts.merged;
  return { sent, skipped: keys.length - sent };
}
