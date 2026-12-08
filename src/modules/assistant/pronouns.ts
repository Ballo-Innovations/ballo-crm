// Which pronoun Brutus may use for a person (George's rule, 2026-12-08): infer he or she from a
// common first name only when confident; unisex or unknown names get none, so the text uses the
// person's name or "their". Pure: a table, no guessing from spelling.

export type Pronoun = "he" | "she";

const MALE = [
  // Zambian and wider African names
  "moses",
  "joseph",
  "daniel",
  "peter",
  "john",
  "james",
  "david",
  "paul",
  "emmanuel",
  "elijah",
  "isaac",
  "jacob",
  "samuel",
  "stephen",
  "kelvin",
  "kenneth",
  "patrick",
  "francis",
  "charles",
  "lameck",
  "mwamba",
  "mulenga",
  "kalaba",
  "kunda",
  "mwansa",
  "chileshe",
  "kabwe",
  "musonda",
  "lubinda",
  "kangwa",
  "kasonde",
  "chibuye",
  "kondwani",
  "mapalo",
  "chisanga",
  "kwame",
  "kofi",
  "oluwaseun",
  "tendai",
  "tatenda",
  "sipho",
  "thabo",
  "bongani",
  "lungu",
  "edgar",
  "levy",
  "hakainde",
  "frederick",
  "kenneth",
  "michael",
  "george",
  "richard",
  "robert",
  "william",
  "thomas",
  "andrew",
  "mark",
  "brian",
  "victor",
  "simon",
  "martin",
  "henry",
  "felix",
  "allan",
  "alex",
  "christopher",
  "matthew",
  "benjamin",
  "jonathan",
  "nathan",
  "gift",
  "brighton",
];

const FEMALE = [
  "mercy",
  "grace",
  "natasha",
  "lombe",
  "ruth",
  "mary",
  "esther",
  "sarah",
  "rebecca",
  "rachel",
  "agnes",
  "beatrice",
  "dorothy",
  "elizabeth",
  "florence",
  "gertrude",
  "joyce",
  "martha",
  "monica",
  "naomi",
  "patience",
  "precious",
  "prudence",
  "memory",
  "faith",
  "hope",
  "charity",
  "chilufya",
  "mwila",
  "namwinga",
  "nchimunya",
  "chipo",
  "thandiwe",
  "thandi",
  "nomsa",
  "busisiwe",
  "ama",
  "akosua",
  "wanjiru",
  "nalishebo",
  "inonge",
  "mutinta",
  "choolwe",
  "anna",
  "susan",
  "jane",
  "janet",
  "linda",
  "catherine",
  "margaret",
  "victoria",
  "angela",
  "christine",
  "diana",
  "lucy",
  "emily",
  "jessica",
  "olivia",
  "sophia",
  "chloe",
  "hannah",
  "maureen",
  "brenda",
  "doreen",
  "irene",
  "loveness",
  "violet",
  "rose",
  "ireen",
];

/** Names given to both men and women: always null, even if a list above holds them. */
const UNISEX = [
  "chanda",
  "bwalya",
  "mutale",
  "mwape",
  "chola",
  "mumba",
  "musonda",
  "kunda",
  "mapalo",
  "chisanga",
  "chileshe",
  "mwila",
  "chipo",
  "natasha",
  "alex",
  "sam",
  "jordan",
  "taylor",
  "chris",
  "jamie",
  "robin",
  "gift",
];

const unisex = new Set(UNISEX);
const TABLE = new Map<string, Pronoun>([
  ...MALE.filter((n) => !unisex.has(n)).map((n) => [n, "he"] as const),
  ...FEMALE.filter((n) => !unisex.has(n)).map((n) => [n, "she"] as const),
]);

/** "he" or "she" when the first name is a known one of a single gender; otherwise null. */
export function pronounFor(firstName: string | null | undefined): Pronoun | null {
  const key = (firstName ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  return TABLE.get(key) ?? null;
}

/** The pronoun for a full name, from its first word. */
export function pronounForName(fullName: string): Pronoun | null {
  return pronounFor(fullName.trim().split(/\s+/)[0]);
}

/** The prompt's instruction for one person: which pronoun, or none. */
export function pronounHint(fullName: string): string {
  const p = pronounForName(fullName);
  if (p === "he") return "refer to him as he/his";
  if (p === "she") return "refer to her as she/her";
  return "no gendered pronoun: use the name or their";
}

const PRONOUN_WORDS: Record<Pronoun, RegExp> = {
  he: /\b(he|him|his|himself)\b/i,
  she: /\b(she|her|hers|herself)\b/i,
};

/**
 * Whether text uses only the gendered pronouns the listed people allow: "he" words need at least
 * one person inferred as he, "she" words one inferred as she. With no inference, none at all.
 */
export function pronounsAllowed(text: string, names: readonly string[]): boolean {
  const allowed = new Set(names.map(pronounForName).filter((p): p is Pronoun => p !== null));
  return (Object.keys(PRONOUN_WORDS) as Pronoun[]).every(
    (p) => allowed.has(p) || !PRONOUN_WORDS[p].test(text),
  );
}
