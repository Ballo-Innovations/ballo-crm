// leadimport module - the rules (Lead capture, Imports). Pure: what kind of file it is, the
// people in a CSV, in a PDF's text or on Brutus's reading of a photo, and how each matches what
// the CRM already holds. Nothing here reads or writes the database.

import type { CardContact } from "@/lib/llm";
import { sameCompany } from "@/modules/leadgen/service";

import type { ImportKind, PersonMatch, ReadPerson } from "./types";

/** The largest file read: about a 10 MB photo or spreadsheet. */
export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
/** The most people one file can hold; the rest are left out. */
export const MAX_IMPORT_PEOPLE = 500;
/** What the drop zone tells people it takes. */
export const IMPORT_ACCEPT = ".csv,.pdf,.jpg,.jpeg,.png,.webp";

const EXT_KIND: Record<string, ImportKind> = {
  csv: "CSV",
  pdf: "PDF",
  jpg: "IMAGE",
  jpeg: "IMAGE",
  png: "IMAGE",
  webp: "IMAGE",
};
const MIME_KIND: Record<string, ImportKind> = {
  "text/csv": "CSV",
  "application/pdf": "PDF",
  "image/jpeg": "IMAGE",
  "image/png": "IMAGE",
  "image/webp": "IMAGE",
};
/** The image types Brutus reads, as data URL media types. */
export const IMAGE_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

export type ImportFileCheck = { ok: true; kind: ImportKind } | { ok: false; reason: string };

export function checkImportFile(file: {
  name: string;
  size: number;
  type?: string | null;
}): ImportFileCheck {
  if (file.size <= 0) return { ok: false, reason: "That file is empty." };
  if (file.size > MAX_IMPORT_BYTES) {
    return { ok: false, reason: "That file is over 10 MB. Try a smaller one." };
  }
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  const kind = EXT_KIND[ext] ?? MIME_KIND[(file.type ?? "").toLowerCase()];
  if (!kind) {
    return {
      ok: false,
      reason: "Use a CSV, a PDF, or a JPG, PNG or WebP photo.",
    };
  }
  return { ok: true, kind };
}

// ---------- Cleaning ----------

const EMAIL_IN = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
const EMAIL_ONLY = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const PHONE_IN = /\+?\d[\d ()-]{7,}\d/;

const clean = (v: string | null | undefined, max = 200): string | null => {
  const t = (v ?? "").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};

function cleanEmail(v: string | null | undefined): string | null {
  const t = clean(v);
  return t && EMAIL_ONLY.test(t) ? t.toLowerCase() : null;
}

function cleanPhone(v: string | null | undefined): string | null {
  const t = clean(v, 40);
  if (!t) return null;
  return (t.match(/\d/g) ?? []).length >= 9 ? t : null;
}

/** The last nine digits of a number, so "+260 97 555 0192" and "0975550192" are one. */
export function phoneKey(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 9 ? digits.slice(-9) : null;
}

function numbered(people: Omit<ReadPerson, "key">[]): ReadPerson[] {
  return people
    .filter((p) => p.name || p.company || p.email || p.phone)
    .slice(0, MAX_IMPORT_PEOPLE)
    .map((p, i) => ({ key: `p${i + 1}`, ...p }));
}

// ---------- CSV ----------

type Column = "name" | "first" | "last" | "company" | "email" | "phone" | "role";

const HEADER_COLUMN: Record<string, Column> = {
  name: "name",
  "full name": "name",
  contact: "name",
  "contact name": "name",
  person: "name",
  "first name": "first",
  firstname: "first",
  "given name": "first",
  "last name": "last",
  lastname: "last",
  surname: "last",
  company: "company",
  "company name": "company",
  organisation: "company",
  organization: "company",
  business: "company",
  employer: "company",
  account: "company",
  email: "email",
  "email address": "email",
  "e mail": "email",
  "work email": "email",
  phone: "phone",
  "phone number": "phone",
  mobile: "phone",
  "mobile number": "phone",
  cell: "phone",
  telephone: "phone",
  tel: "phone",
  whatsapp: "phone",
  role: "role",
  title: "role",
  "job title": "role",
  position: "role",
  designation: "role",
};

const headerKey = (h: string) =>
  h
    .toLowerCase()
    .replace(/[^a-z]+/g, " ")
    .trim();

/** The people in a CSV whose first row names its columns (any order, common names). */
export function peopleFromCsv(rows: readonly string[][]): ReadPerson[] {
  const [header, ...body] = rows;
  if (!header) return [];
  const columns = header.map((h) => HEADER_COLUMN[headerKey(h)] ?? null);
  if (!columns.some(Boolean)) return [];
  const at = (row: readonly string[], c: Column) => {
    const i = columns.indexOf(c);
    return i >= 0 ? (row[i] ?? null) : null;
  };
  return numbered(
    body.map((row) => {
      const joined = [clean(at(row, "first")), clean(at(row, "last"))].filter(Boolean).join(" ");
      return {
        name: clean(at(row, "name")) ?? clean(joined),
        role: clean(at(row, "role")),
        company: clean(at(row, "company")),
        email: cleanEmail(at(row, "email")),
        phone: cleanPhone(at(row, "phone")),
      };
    }),
  );
}

// ---------- A photo, read by Brutus ----------

export function peopleFromCards(cards: readonly CardContact[]): ReadPerson[] {
  return numbered(
    cards.map((c) => ({
      name: clean([c.firstName, c.lastName].filter(Boolean).join(" ")),
      role: clean(c.jobTitle),
      company: clean(c.company),
      email: cleanEmail(c.email),
      phone: cleanPhone(c.phone),
    })),
  );
}

// ---------- A PDF's text ----------

/** Words that end or mark a company's name ("Chipata Water Trust", "Kafue Cement Ltd"). */
const COMPANY_WORDS = new Set([
  "ltd",
  "limited",
  "plc",
  "inc",
  "llc",
  "trust",
  "hospital",
  "clinic",
  "bank",
  "co",
  "company",
  "group",
  "council",
  "school",
  "university",
  "college",
  "ministry",
  "logistics",
  "pharmacies",
  "pharmacy",
  "cement",
  "services",
  "holdings",
  "corporation",
  "enterprises",
  "industries",
  "mining",
  "farms",
  "foods",
  "telecom",
  "networks",
  "consulting",
  "agency",
  "authority",
  "utility",
  "energy",
  "solutions",
  "systems",
  "exporters",
  "transport",
]);

/** Words a job title is made of ("IT Officer", "Head of Procurement"). */
const ROLE_WORDS = new Set([
  "it",
  "ict",
  "officer",
  "manager",
  "director",
  "head",
  "chief",
  "ceo",
  "cto",
  "cfo",
  "coo",
  "md",
  "procurement",
  "purchasing",
  "engineer",
  "engineering",
  "administrator",
  "admin",
  "assistant",
  "lead",
  "coordinator",
  "analyst",
  "accountant",
  "owner",
  "founder",
  "sales",
  "finance",
  "operations",
  "technology",
  "technical",
  "infrastructure",
  "marketing",
  "secretary",
  "supervisor",
  "executive",
  "general",
  "senior",
  "of",
  "and",
]);

const LABELS = /\b(e-?mail|tel|telephone|phone|mobile|cell|fax|whatsapp)\b\s*:?/gi;
const words = (s: string) => s.split(" ").filter(Boolean);
const bare = (w: string) => w.toLowerCase().replace(/[^a-z]/g, "");
const hasCompanyWord = (s: string) => words(s).some((w) => COMPANY_WORDS.has(bare(w)));

type Found = { email: string | null; phone: string | null; rest: string };

function contactsIn(line: string): Found {
  const email = line.match(EMAIL_IN)?.[0] ?? null;
  let rest = email ? line.replace(email, " ") : line;
  const phoneRaw = rest.match(PHONE_IN)?.[0] ?? null;
  const phone = cleanPhone(phoneRaw);
  if (phone && phoneRaw) rest = rest.replace(phoneRaw, " ");
  rest = rest
    .replace(LABELS, " ")
    .replace(/[|,;]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return { email: cleanEmail(email), phone, rest };
}

/** "Grace Mwansa IT Officer Chipata Water Trust": a name, then a title, then the company. */
function fromRow(text: string): Pick<ReadPerson, "name" | "role" | "company"> {
  const w = words(text);
  const name = clean(w.slice(0, 2).join(" "));
  const tail = w.slice(2);
  let i = 0;
  while (i < tail.length && ROLE_WORDS.has(bare(tail[i]!))) i += 1;
  return { name, role: clean(tail.slice(0, i).join(" ")), company: clean(tail.slice(i).join(" ")) };
}

/** A card-like block: the name first, then a title and the company in either order. */
function fromBlock(lines: readonly string[]): Pick<ReadPerson, "name" | "role" | "company"> {
  const [name, ...rest] = lines;
  const company = rest.find(hasCompanyWord) ?? null;
  const role = rest.find((l) => l !== company) ?? null;
  return { name: clean(name), role: clean(role), company: clean(company) };
}

/**
 * The people in a PDF's text: a line holding a name, title, company and an email or phone (a
 * sign-in sheet or a table), or a block of lines with the email and phone on lines of their own
 * (a contact list). Text with no email or phone holds nobody.
 */
export function peopleFromText(text: string): ReadPerson[] {
  const out: Omit<ReadPerson, "key">[] = [];
  let pending: string[] = [];
  // The person being read from a block; a holder, so the helpers below can close it.
  const state: { open: Omit<ReadPerson, "key"> | null } = { open: null };
  const close = () => {
    if (state.open) out.push(state.open);
    state.open = null;
  };
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (!line) {
      close();
      pending = [];
      continue;
    }
    const found = contactsIn(line);
    const hasContact = Boolean(found.email || found.phone);
    if (!hasContact) {
      close();
      pending = [...pending, line].slice(-3);
      continue;
    }
    if (words(found.rest).length >= 2) {
      close();
      out.push({ ...fromRow(found.rest), email: found.email, phone: found.phone });
      pending = [];
      continue;
    }
    const current = state.open;
    if (current && !(found.email && current.email) && !(found.phone && current.phone)) {
      current.email ??= found.email;
      current.phone ??= found.phone;
      continue;
    }
    close();
    state.open = { ...fromBlock(pending), email: found.email, phone: found.phone };
    pending = [];
  }
  close();
  return numbered(out);
}

// ---------- Matching ----------

export type MatchIndex = {
  accounts: readonly { name: string }[];
  contacts: readonly { email: string | null; phone: string | null; accountName: string }[];
  leads: readonly { email: string | null; phone: string | null; company: string }[];
};

/** How one person matches what the CRM holds (see `PersonMatch`). */
export function matchPerson(
  p: Omit<ReadPerson, "key"> & { key?: string },
  index: MatchIndex,
): { match: PersonMatch; accountName?: string } {
  const email = p.email?.toLowerCase() ?? null;
  const phone = phoneKey(p.phone);
  const same = (e: string | null, ph: string | null) =>
    (email && e?.toLowerCase() === email) || (phone && phoneKey(ph) === phone);
  const contact = index.contacts.find((c) => same(c.email, c.phone));
  if (contact) return { match: "EXISTING_ACCOUNT", accountName: contact.accountName };
  if (index.leads.some((l) => same(l.email, l.phone))) return { match: "EXISTING_LEAD" };
  if ((!email && !phone) || (!p.name && !p.company)) return { match: "UNCLEAR" };
  const account = p.company ? index.accounts.find((a) => sameCompany(a.name, p.company)) : null;
  if (account) return { match: "EXISTING_ACCOUNT", accountName: account.name };
  if (p.company && index.leads.some((l) => sameCompany(l.company, p.company))) {
    return { match: "EXISTING_LEAD" };
  }
  return { match: "NEW" };
}

// ---------- History ----------

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function importSummary(row: {
  sentAt: Date | null;
  peopleCount: number;
  suggested: number;
  merged: number;
  duplicate: number;
  existing: number;
  skipped: number;
}): string {
  if (!row.sentAt) return `${count(row.peopleCount, "person", "people")} found, not sent yet`;
  const parts = [
    row.suggested ? `${row.suggested} sent to Suggested` : null,
    row.merged ? `${row.merged} added to an open lead` : null,
    row.duplicate ? `${row.duplicate} already sent` : null,
    row.existing ? `${row.existing} already a contact` : null,
    row.skipped ? `${row.skipped} skipped` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "Nobody was sent";
}
