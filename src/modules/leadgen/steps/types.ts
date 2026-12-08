// leadgen module - the typed interfaces of the intake steps (E13-03, spec section 1).
// After the draft is built, ingestLead runs triage -> enrich -> score -> assign. Each step reads
// the lead as built so far and returns only the fields it may change; the runner applies them.
// Later tickets replace a step's body: triage E13-28, enrich E13-29/32/39, score E13-30,
// assign E13-18.

import type { Grade, LeadChannel, LeadKind, LeadStatus, LeadTriage } from "@prisma/client";

import type { SectorKey } from "@/modules/sectors/types";

import type { TenantClient } from "@/lib/tenant-db";

import type { EvidenceRow, MessageRow } from "../service";
import type { Enrichment, IdentityInput } from "../types";

/** The lead as the steps see it, before it is saved. */
export type StepLead = {
  company: string;
  contactName: string;
  email: string | null;
  phone: string | null;
  sector: SectorKey | null;
  notes: string;
  channel: LeadChannel;
  kind: LeadKind;
  status: LeadStatus;
  sourceKey: string | null;
  campaign: string | null;
  confidence: number | null;
  accountId: string | null;
  contractId: string | null;
  ownerId: string | null;
  triage: LeadTriage | null;
  rejectedReason: string | null;
  fitScore: number | null;
  grade: Grade | null;
  fitFactors: Record<string, number> | null;
  enrichment: Enrichment;
  slaDueAt: Date | null;
  evidence: readonly EvidenceRow[];
  messages: readonly MessageRow[];
  identities: readonly IdentityInput[];
};

export type StepContext = {
  organisationId: string;
  /** Pinned to the organisation (ADR-005): a step never reads another one's data. */
  db: TenantClient;
  now: Date;
  /** Who sent the item: an API key's owner, or null for a webhook or a source run. */
  actorId: string | null;
  /** Aborted when the step runs out of time; network work should pass it on. */
  signal: AbortSignal;
};

/** Triage (E13-28): a non-sales message is saved as Rejected with its label as the reason. */
export type TriagePatch = {
  triage?: LeadTriage | null;
  status?: Extract<LeadStatus, "REJECTED">;
  rejectedReason?: string | null;
  /** The label and its words, and what a sales enquiry names (town, service), with quotes. */
  enrichment?: Enrichment;
  /** The company a sales enquiry names; taken only while the lead has none of its own. */
  company?: string;
};

/** Enrich (E13-29, E13-32, E13-39): values with provenance; fills only empty fields. */
export type EnrichPatch = {
  enrichment?: Enrichment;
  fill?: Partial<Pick<StepLead, "sector" | "email" | "phone" | "contactName">>;
  /** Enrichers that threw: skipped, the others still ran; the runner logs them. */
  failedEnrichers?: string[];
};

/** Score (E13-30): fit score 0 to 100, its grade and the factors behind it. */
export type ScorePatch = {
  fitScore?: number | null;
  grade?: Grade | null;
  fitFactors?: Record<string, number> | null;
};

/** Assign (E13-18): an owner and the first-response deadline. */
export type AssignPatch = {
  ownerId?: string | null;
  slaDueAt?: Date | null;
};

export type StepPatches = {
  triage: TriagePatch;
  enrich: EnrichPatch;
  score: ScorePatch;
  assign: AssignPatch;
};

export type StepName = keyof StepPatches;

export type LeadStep<N extends StepName> = {
  name: N;
  /** How long the step may take before it is skipped. */
  timeoutMs: number;
  run(lead: Readonly<StepLead>, ctx: StepContext): Promise<StepPatches[N]>;
};

export type Steps = { [N in StepName]: LeadStep<N> };

/** A step that threw or ran out of time: logged, skipped, and the lead is still saved. */
export type StepFailure = { step: StepName; error: string };
