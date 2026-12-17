// saleskit module - the sales kit in a deal and the Kit library (page review, 16 Dec 2026).
//
// The kit itself lives in three modules (competitors, playbook, materials); this one puts it
// together for one deal (the deal's Sales kit tab) and for the people who keep it (Kit library
// under Pipeline, with the coverage grid that shows what is missing).

import type { CommitteeRole, Grade } from "@prisma/client";
import { z } from "zod";

import { competitorInputSchema, type Battlecard } from "@/modules/competitors/types";
import type { MaterialRow } from "@/modules/materials/types";
import type { StageKey } from "@/modules/pipeline/types";
import { objectionInputSchema } from "@/modules/playbook/types";
import type { DealDiscovery, GuideView, ObjectionView } from "@/modules/playbook/types";
import type { SectorKey } from "@/modules/sectors/types";

/** The deal modal's tabs, as `?tab=` names them; Overview is the default and has no value. */
export const DEAL_TAB_KEYS = ["overview", "score", "kit"] as const;
export type DealTabKey = (typeof DEAL_TAB_KEYS)[number];

/** The Kit library's sections, as `?section=` names them; Coverage is the default. */
export const KIT_SECTIONS = ["coverage", "battlecards", "playbook", "materials"] as const;
export type KitSection = (typeof KIT_SECTIONS)[number];

/** What a library dialog shows (`?open=`): one item, or the form for a new one. */
export const KIT_ITEMS = ["bc", "ans", "guide", "mat"] as const;
export type KitItem = (typeof KIT_ITEMS)[number];
export type KitOpen = { kind: KitItem; id: string } | { kind: "new"; item: KitItem };

/** Our record against a competitor: closed deals that named it in the last 12 months. */
export type KitRecord = {
  met: number;
  won: number;
  /** Most deals first. */
  bySector: { sector: SectorKey; won: number; closed: number }[];
  topLossReason: { reason: string; count: number } | null;
};

export type KitBattlecard = Battlecard & { record: KitRecord };

/** Why a material is offered on a deal, in parts the screen puts into the organisation's words. */
export type MaterialFit = {
  /** Written for the deal's sector. */
  sector: boolean;
  /** The deal's products it covers, in the deal's order. */
  products: string[];
  /** Roles on the deal's buying committee it is written for. */
  roles: CommitteeRole[];
  /** Tied to no sector and no product: it suits every deal. */
  any: boolean;
};

export type KitMaterial = MaterialRow & { fit: MaterialFit };

export type KitContact = {
  id: string;
  name: string;
  firstName: string;
  email: string | null;
  phone: string | null;
  /** Their role on this deal's buying committee, when they are on it. */
  role: CommitteeRole | null;
};

/** The deal's Sales kit tab: everything matched to its products, sector and stage. */
export type DealKit = {
  deal: {
    id: string;
    name: string;
    accountName: string;
    stage: StageKey;
    closed: boolean;
    sector: SectorKey | null;
    products: { code: string; name: string }[];
  };
  /** Null while the organisation has competitors switched off. */
  competitors: {
    named: KitBattlecard[];
    /** Active competitors not named on the deal yet. */
    options: { id: string; name: string }[];
  } | null;
  discovery: DealDiscovery;
  /** The objection answers that fit the deal, most specific first. */
  answers: ObjectionView[];
  /** The materials that fit the deal, closest first. */
  materials: KitMaterial[];
  /** The account's contacts, the buying committee first. */
  contacts: KitContact[];
  can: {
    /** Name competitors, answer discovery questions and send material (owner, manager, admin). */
    editDeal: boolean;
    editBattlecards: boolean;
    editPlaybook: boolean;
    editMaterials: boolean;
  };
};

/** Open deals the user can see, counted for the coverage grid. */
export type OpenDealCounts = {
  total: number;
  byProduct: Record<string, number>;
  bySector: Record<string, number>;
};

/** A question someone asked that the kit could not answer (KnowledgeGap). */
export type KitGap = {
  id: string;
  question: string;
  channel: string;
  askedBy: string | null;
  timesAsked: number;
  lastAskedAt: string;
  productCode: string | null;
};

/** The Kit library: the whole kit, what is missing, and who may change which part. */
export type KitLibrary = {
  competitorsOn: boolean;
  /** Every competitor, active ones first; empty while competitors are switched off. */
  battlecards: KitBattlecard[];
  objections: ObjectionView[];
  guides: GuideView[];
  materials: MaterialRow[];
  products: { code: string; name: string }[];
  openDeals: OpenDealCounts;
  /** Open questions; only for the people who may close them. */
  gaps: KitGap[];
  can: {
    editBattlecards: boolean;
    editPlaybook: boolean;
    editMaterials: boolean;
    answerGaps: boolean;
  };
};

/** An open deal naming a competitor, for the full battlecard. */
export type BattlecardDeal = {
  id: string;
  name: string;
  accountName: string;
  stage: StageKey;
  owner: string;
  amount: number;
  grade: Grade;
  score: number;
};

export type BattlecardDetail = { card: KitBattlecard; openDeals: BattlecardDeal[] };

/** A new battlecard written from inside a deal: the competitor is named on the deal at once. */
export const battlecardOnDealSchema = competitorInputSchema;
export type BattlecardOnDealInput = z.input<typeof battlecardOnDealSchema>;

/** An answer written for a question someone asked: saving it closes the question. */
export const answerGapSchema = z.object({
  gapId: z.string().trim().min(1, "Pick a question.").max(64),
  objection: objectionInputSchema,
});
export type AnswerGapInput = z.input<typeof answerGapSchema>;
