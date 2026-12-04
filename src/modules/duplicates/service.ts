// duplicates module - pure rules (E18-04): normalising, the matching rules as a table, and
// pairing records that match.

import { normalizePhone } from "@/modules/accounts/phone";

import type { DupRecord, DuplicateEntity, DuplicatePair, MatchRuleKey } from "./types";

/** Words that do not tell two companies apart. */
const LEGAL_WORDS = new Set([
  "limited",
  "ltd",
  "plc",
  "inc",
  "incorporated",
  "llc",
  "co",
  "company",
  "corp",
  "corporation",
  "pty",
  "the",
]);

/** Mail providers anyone can use: a shared address domain is not a shared company. */
const FREE_MAIL = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "icloud.com",
  "proton.me",
  "protonmail.com",
  "aol.com",
  "zamtel.zm",
]);

export function normaliseEmail(email: string | null | undefined): string | null {
  const e = email?.trim().toLowerCase();
  return e && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) ? e : null;
}

export function normalisePhoneKey(phone: string | null | undefined): string | null {
  return phone ? normalizePhone(phone) : null;
}

/** "Kafue Foods Ltd." and "KAFUE FOODS LIMITED" are both "kafue foods". */
export function normaliseCompany(name: string | null | undefined): string | null {
  if (!name) return null;
  const words = name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w && !LEGAL_WORDS.has(w));
  const out = words.join(" ");
  return out.length >= 2 ? out : null;
}

/** The registrable host of a website or an email's domain, without www; free mail is ignored. */
export function domainOf(website: string | null | undefined, email?: string | null): string | null {
  let host: string | null = null;
  if (website?.trim()) {
    const raw = website.trim();
    try {
      host = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`).hostname;
    } catch {
      host = null;
    }
  }
  if (!host) {
    const e = normaliseEmail(email);
    host = e ? e.split("@")[1]! : null;
  }
  if (!host) return null;
  host = host.toLowerCase().replace(/^www\./, "");
  return FREE_MAIL.has(host) || !host.includes(".") ? null : host;
}

type Rule = {
  key: MatchRuleKey;
  label: string;
  /** Points towards the 0 to 100 score. */
  weight: number;
  entities: readonly DuplicateEntity[];
  value: (r: DupRecord) => string | null;
};

/** The matching rules (E18-04). Change them here only. */
export const MATCH_RULES: readonly Rule[] = [
  {
    key: "EMAIL",
    label: "Same email",
    weight: 70,
    entities: ["LEAD", "CONTACT"],
    value: (r) => normaliseEmail(r.email),
  },
  {
    key: "PHONE",
    label: "Same phone",
    weight: 50,
    entities: ["LEAD", "CONTACT"],
    value: (r) => normalisePhoneKey(r.phone),
  },
  {
    key: "NAME",
    label: "Same company name",
    weight: 60,
    entities: ["LEAD", "ACCOUNT"],
    value: (r) => normaliseCompany(r.name),
  },
  {
    key: "DOMAIN",
    label: "Same website domain",
    weight: 40,
    entities: ["LEAD", "ACCOUNT"],
    value: (r) => domainOf(r.website, r.email),
  },
];

export const RULE_LABEL: Record<MatchRuleKey, string> = Object.fromEntries(
  MATCH_RULES.map((r) => [r.key, r.label]),
) as Record<MatchRuleKey, string>;

export function scoreOf(rules: readonly MatchRuleKey[]): number {
  const total = rules.reduce((n, k) => n + MATCH_RULES.find((r) => r.key === k)!.weight, 0);
  return Math.min(100, total);
}

/** The rules a candidate shares with one record. */
export function sharedRules(entity: DuplicateEntity, x: DupRecord, y: DupRecord): MatchRuleKey[] {
  return MATCH_RULES.filter((r) => r.entities.includes(entity))
    .filter((r) => {
      const a = r.value(x);
      return a !== null && a === r.value(y);
    })
    .map((r) => r.key);
}

/**
 * Every pair of records that shares at least one rule, best match first. Records are grouped by
 * each rule's value, so this is not a comparison of every record with every other.
 */
export function findPairs(entity: DuplicateEntity, records: readonly DupRecord[]): DuplicatePair[] {
  const pairs = new Map<string, DuplicatePair>();
  for (const rule of MATCH_RULES.filter((r) => r.entities.includes(entity))) {
    const groups = new Map<string, DupRecord[]>();
    for (const rec of records) {
      const v = rule.value(rec);
      if (v) groups.set(v, [...(groups.get(v) ?? []), rec]);
    }
    for (const group of groups.values()) {
      if (group.length < 2 || group.length > 20) continue; // a value shared by many is noise
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          // The older record first: it is usually the one to keep.
          const [a, b] = [group[i]!, group[j]!].sort((x, y) => +x.createdAt - +y.createdAt);
          const key = `${a.id}|${b.id}`;
          const pair = pairs.get(key) ?? { a, b, rules: [], score: 0 };
          if (!pair.rules.includes(rule.key)) pair.rules.push(rule.key);
          pair.score = scoreOf(pair.rules);
          pairs.set(key, pair);
        }
      }
    }
  }
  return [...pairs.values()].sort((x, y) => y.score - x.score || +x.a.createdAt - +y.a.createdAt);
}

/** Records a new one would duplicate, best first (the warning on create and import). */
export function matchesFor(
  entity: DuplicateEntity,
  candidate: DupRecord,
  records: readonly DupRecord[],
): { record: DupRecord; rules: MatchRuleKey[]; score: number }[] {
  return records
    .filter((r) => r.id !== candidate.id)
    .map((record) => {
      const rules = sharedRules(entity, candidate, record);
      return { record, rules, score: scoreOf(rules) };
    })
    .filter((m) => m.rules.length > 0)
    .sort((x, y) => y.score - x.score);
}
