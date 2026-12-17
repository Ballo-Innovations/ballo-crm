// saleskit module - pure rules for the sales kit in a deal and the Kit library (page review,
// 16 Dec 2026): which tab and section a URL opens, where the old pages lead, what material fits
// a deal and why, and what the coverage grid counts. Nothing here reads or writes data.

import type { CommitteeRole } from "@prisma/client";

import type { HeadToHead } from "@/modules/competitors/service";
import { fitScore, materialFits, type MaterialCore } from "@/modules/materials/service";
import type { StageKey } from "@/modules/pipeline/types";
import type { SectorKey } from "@/modules/sectors/types";

import {
  DEAL_TAB_KEYS,
  KIT_ITEMS,
  KIT_SECTIONS,
  type DealTabKey,
  type KitItem,
  type KitOpen,
  type KitRecord,
  type KitSection,
  type MaterialFit,
  type OpenDealCounts,
} from "./types";

type Raw = string | string[] | null | undefined;

const first = (raw: Raw): string => (Array.isArray(raw) ? (raw[0] ?? "") : (raw ?? ""));

/** The deal modal's tab from `?tab=`: Sales kit, Score, or Overview for anything else. */
export function dealTabFrom(raw: Raw): DealTabKey {
  const v = first(raw);
  return (DEAL_TAB_KEYS as readonly string[]).includes(v) ? (v as DealTabKey) : "overview";
}

/** The Kit library's section from `?section=`; Battlecards only while competitors are on. */
export function kitSectionFrom(raw: Raw, competitorsOn: boolean): KitSection {
  const v = first(raw);
  if (!(KIT_SECTIONS as readonly string[]).includes(v)) return "coverage";
  if (v === "battlecards" && !competitorsOn) return "coverage";
  return v as KitSection;
}

const ID = /^[\w-]{1,64}$/;
const OPEN_ITEM = new RegExp(`^(${KIT_ITEMS.join("|")}):(.+)$`);
const OPEN_NEW = new RegExp(`^new-(${KIT_ITEMS.join("|")})$`);

/** A library dialog from `?open=`: `bc:<id>`, `ans:<id>`, `guide:<id>`, `mat:<id>` or `new-<item>`. */
export function parseKitOpen(raw: Raw): KitOpen | null {
  const v = first(raw);
  const item = OPEN_ITEM.exec(v);
  if (item) return ID.test(item[2]!) ? { kind: item[1] as KitItem, id: item[2]! } : null;
  const fresh = OPEN_NEW.exec(v);
  return fresh ? { kind: "new", item: fresh[1] as KitItem } : null;
}

export function kitOpenParam(open: KitOpen): string {
  return open.kind === "new" ? `new-${open.item}` : `${open.kind}:${open.id}`;
}

/** What the old pages opened (`?open=`), as the library's dialog. */
const LEGACY_OPEN: Record<"competitors" | "playbook" | "materials", (v: string) => KitOpen | null> =
  {
    competitors: (v) => (v === "new" ? { kind: "new", item: "bc" } : { kind: "bc", id: v }),
    playbook: (v) => {
      if (v === "new-objection") return { kind: "new", item: "ans" };
      if (v === "new-guide") return { kind: "new", item: "guide" };
      if (v.startsWith("o:")) return { kind: "ans", id: v.slice(2) };
      if (v.startsWith("g:")) return { kind: "guide", id: v.slice(2) };
      return null;
    },
    materials: (v) => (v === "new" ? { kind: "new", item: "mat" } : { kind: "mat", id: v }),
  };

const LEGACY_SECTION = {
  competitors: "battlecards",
  playbook: "playbook",
  materials: "materials",
} as const satisfies Record<string, KitSection>;

const PRODUCT_CODE = /^[\w.-]{1,40}$/;

/**
 * Where an old Competitors, Playbook or Materials link leads in the Kit library: the matching
 * section, with the item it had open (and Materials' product filter). Anything unreadable is
 * dropped, so a bad link still lands on the section.
 */
export function legacyKitHref(
  page: keyof typeof LEGACY_SECTION,
  raw: Record<string, Raw>,
): string {
  const q = new URLSearchParams({ section: LEGACY_SECTION[page] });
  const asked = first(raw.open);
  const open = asked ? LEGACY_OPEN[page](asked) : null;
  if (open && (open.kind === "new" || ID.test(open.id))) q.set("open", kitOpenParam(open));
  const product = first(raw.product);
  if (page === "materials" && PRODUCT_CODE.test(product)) q.set("product", product);
  return `/pipeline/kit?${q}`;
}

// The en and em dashes people paste as bullets, written as escapes.
const BULLET = /^(?:[-*\u2013\u2014]\s+|\u2022\s*|\d{1,2}[.)]\s+)/;

/** A battlecard's free text as points: one per line, bullets and numbering dropped. */
export function bulletLines(text: string | null | undefined): string[] {
  return (text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim().replace(BULLET, "").trim())
    .filter(Boolean);
}

type CardText = { positioning: string; strengths: string; weaknesses: string; questions: string };

/** A battlecard says something beyond the competitor's name. */
export function battlecardWritten(c: CardText): boolean {
  return [c.positioning, c.strengths, c.weaknesses, c.questions].some((t) => t.trim() !== "");
}

/** "Copy as text": the battlecard as plain lines a rep can paste anywhere. */
export function battlecardText(c: CardText & { name: string }): string {
  const parts = [`${c.name}: battlecard`];
  if (c.positioning.trim()) parts.push("", "How we win", c.positioning.trim());
  const list = (title: string, text: string) => {
    const points = bulletLines(text);
    if (points.length) parts.push("", title, ...points.map((p) => `- ${p}`));
  };
  list("They win on", c.strengths);
  list("They lose on", c.weaknesses);
  list("Ask the buyer", c.questions);
  return parts.join("\n");
}

/** Our record against one competitor, as the battlecard shows it. */
export function kitRecord(h: HeadToHead): KitRecord {
  return {
    met: h.met.closed,
    won: h.met.won,
    bySector: h.bySector.map((s) => ({ sector: s.sector, won: s.won, closed: s.closed })),
    topLossReason: h.topLossReason,
  };
}

/** "Copy all" on a discovery guide: the questions as a numbered list. */
export function guideText(questions: readonly string[]): string {
  return questions.map((q, i) => `${i + 1}. ${q}`).join("\n");
}

type DealForMaterials = {
  sector: SectorKey | null;
  productCodes: readonly string[];
  /** The roles on the deal's buying committee. */
  roles: readonly CommitteeRole[];
};

/**
 * The materials to offer on a deal (the Sales kit tab's "Send next"): those that fit its sector
 * and products (never retired ones), closest first. Same sector counts 2, each shared product 1
 * and being written for a role on its buying committee 1; ties go by title.
 */
export function kitMaterials<T extends MaterialCore & { roles: readonly CommitteeRole[] }>(
  items: readonly T[],
  deal: DealForMaterials,
): (T & { fit: MaterialFit })[] {
  return items
    .filter((m) => materialFits(m, deal))
    .map((m) => {
      const fit: MaterialFit = {
        sector: !!m.sector && m.sector === deal.sector,
        products: deal.productCodes.filter((c) => m.productCodes.includes(c)),
        roles: m.roles.filter((r) => deal.roles.includes(r)),
        any: !m.sector && m.productCodes.length === 0,
      };
      return { m, fit, rank: fitScore(m, deal) + (fit.roles.length ? 1 : 0) };
    })
    .sort((a, b) => b.rank - a.rank || a.m.title.localeCompare(b.m.title))
    .map(({ m, fit }) => ({ ...m, fit }));
}

/** Open deals counted for the coverage grid: in all, per product and per sector. */
export function openDealCounts(
  deals: readonly { productCodes: readonly string[]; sector: SectorKey | null }[],
): OpenDealCounts {
  const byProduct: Record<string, number> = {};
  const bySector: Record<string, number> = {};
  for (const d of deals) {
    for (const code of new Set(d.productCodes)) byProduct[code] = (byProduct[code] ?? 0) + 1;
    if (d.sector) bySector[d.sector] = (bySector[d.sector] ?? 0) + 1;
  }
  return { total: deals.length, byProduct, bySector };
}

type CoverageObjection = { productCode: string | null; sector: SectorKey | null };
type CoverageMaterial = {
  productCodes: readonly string[];
  sector: SectorKey | null;
  retired: boolean;
};

export type GuideSlot = { stage: StageKey; guideId: string | null; questions: number };

export type ProductCoverage = {
  /** Null for the last row: what is tied to no product, which every deal sees. */
  code: string | null;
  name: string | null;
  answers: number;
  /** One slot per open stage, in pipeline order; none on the last row. */
  guides: GuideSlot[];
  materials: number;
  openDeals: number;
};

/**
 * The coverage grid by product: for each product its objection answers, its discovery
 * questions at each open stage and its materials (retired ones left out), and the open deals
 * that include it. A dashed cell (zero, or a stage without questions) is a gap.
 */
export function coverageByProduct(input: {
  products: readonly { code: string; name: string }[];
  stages: readonly StageKey[];
  objections: readonly CoverageObjection[];
  guides: readonly {
    id: string;
    productCode: string;
    stageKey: StageKey;
    questions: readonly string[];
  }[];
  materials: readonly CoverageMaterial[];
  openDeals: OpenDealCounts;
}): ProductCoverage[] {
  const active = input.materials.filter((m) => !m.retired);
  const rows: ProductCoverage[] = input.products.map((p) => ({
    code: p.code,
    name: p.name,
    answers: input.objections.filter((o) => o.productCode === p.code).length,
    guides: input.stages.map((stage) => {
      const g = input.guides.find((x) => x.productCode === p.code && x.stageKey === stage);
      return { stage, guideId: g?.id ?? null, questions: g?.questions.length ?? 0 };
    }),
    materials: active.filter((m) => m.productCodes.includes(p.code)).length,
    openDeals: input.openDeals.byProduct[p.code] ?? 0,
  }));
  rows.push({
    code: null,
    name: null,
    answers: input.objections.filter((o) => !o.productCode).length,
    guides: [],
    materials: active.filter((m) => m.productCodes.length === 0).length,
    openDeals: input.openDeals.total,
  });
  return rows;
}

export type SectorCoverage = {
  /** Null for the last row: what is tied to no sector. */
  sector: SectorKey | null;
  answers: number;
  materials: number;
  openDeals: number;
};

/**
 * The coverage grid by sector: the organisation's sectors in its order (an archived one only
 * while answers or materials still use it), then what is tied to no sector.
 */
export function coverageBySector(input: {
  sectors: readonly { key: SectorKey; archived: boolean }[];
  objections: readonly CoverageObjection[];
  materials: readonly CoverageMaterial[];
  openDeals: OpenDealCounts;
}): SectorCoverage[] {
  const active = input.materials.filter((m) => !m.retired);
  const row = (sector: SectorKey | null): SectorCoverage => ({
    sector,
    answers: input.objections.filter((o) => (o.sector ?? null) === sector).length,
    materials: active.filter((m) => (m.sector ?? null) === sector).length,
    openDeals: sector ? (input.openDeals.bySector[sector] ?? 0) : input.openDeals.total,
  });
  return [
    ...input.sectors
      .map((s) => ({ s, r: row(s.key) }))
      .filter(({ s, r }) => !s.archived || r.answers > 0 || r.materials > 0)
      .map(({ r }) => r),
    row(null),
  ];
}

const GAP_SOURCE: Record<string, string> = {
  chat: "asked Brutus",
  draft: "asked while drafting a reply",
  email: "asked by email",
  sms: "asked by SMS",
  phone: "asked on a call",
  web_form: "asked on the web form",
  whatsapp: "asked on WhatsApp",
  facebook: "asked on Facebook",
  instagram: "asked on Instagram",
  linkedin: "asked on LinkedIn",
  tiktok: "asked on TikTok",
  x: "asked on X",
};

/**
 * Where an unanswered question was asked, to follow who asked it ("Ruth Phiri asked Brutus",
 * "Someone asked on WhatsApp"): Brutus, a reply being drafted, or a channel a lead wrote on.
 */
export function gapSource(channel: string): string {
  const key = channel.toLowerCase();
  return GAP_SOURCE[key] ?? `asked on ${key.replace(/_/g, " ")}`;
}
