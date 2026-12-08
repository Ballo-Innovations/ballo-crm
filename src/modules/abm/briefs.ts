// abm module - role briefs: what to say to each member of a deal's buying committee, the proof
// material that fits their role, and a short message Brutus words from the brief.
//
// Reads only. The brief itself is rules (service.ts); Brutus only rewords it, checked against
// its facts, with the template message as the fallback.

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { generateNarrativeResult } from "@/lib/llm";
import type { NarrativeDeps } from "@/lib/narrative-client";
import { assertCan, canEditRecord, opportunityReadFilter } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { validationError } from "@/lib/validation";
import { getIndustryView } from "@/modules/industry/queries";
import { checkFacts } from "@/modules/intelligence/narrative/service";
import { materialsForRole } from "@/modules/materials/service";
import { missingCommitteeRoles } from "@/modules/pipeline/service";

import {
  briefFacts,
  briefFallbackMessage,
  briefPrompt,
  memberBrief,
  type BriefInput,
  type MemberBrief,
} from "./service";
import { briefDraftSchema, type BriefDraft, type MemberBriefView } from "./types";

/** How many pieces of material a brief suggests. */
const BRIEF_MATERIALS = 3;

/** A person clicks and waits for this draft, so it may take longer than a page's narrative. */
const DRAFT_TIMEOUT_MS = 20_000;

async function loadBrief(user: SessionUser, memberId: string) {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const member = await db.committeeMember.findFirst({
    where: { id: String(memberId), opportunity: opportunityReadFilter(user) },
    select: {
      id: true,
      role: true,
      engaged: true,
      contact: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          phone: true,
          stance: true,
        },
      },
      opportunity: {
        select: {
          id: true,
          name: true,
          ownerId: true,
          productCodes: true,
          account: { select: { name: true, sector: true } },
          committee: { select: { role: true } },
        },
      },
    },
  });
  if (!member) throw new AppError("NOT_FOUND", "That committee member isn't available.");
  const opp = member.opportunity;
  const [products, assets, view] = await Promise.all([
    db.product.findMany({
      where: { code: { in: opp.productCodes } },
      select: { code: true, name: true },
    }),
    db.salesAsset.findMany({
      where: { retiredAt: null },
      select: {
        id: true,
        title: true,
        kind: true,
        sector: true,
        productCodes: true,
        roles: true,
        retiredAt: true,
      },
    }),
    getIndustryView(user.organisationId),
  ]);
  const name = new Map(products.map((p) => [p.code, p.name]));
  const labels = view.vocabulary.labels.committeeRole;
  const input: BriefInput = {
    role: member.role,
    stance: member.contact.stance,
    engaged: member.engaged,
    firstName: member.contact.firstName,
    accountName: opp.account.name,
    dealName: opp.name,
    productNames: opp.productCodes.map((c) => name.get(c) ?? c),
    missingRoles: missingCommitteeRoles(opp.committee).map((r) => labels[r]),
  };
  const brief = memberBrief(input);
  const materials = materialsForRole(
    assets.map((a) => ({ ...a, retired: !!a.retiredAt })),
    { sector: opp.account.sector, productCodes: opp.productCodes },
    member.role,
    brief.proof,
  );
  return { member, opp, input, brief, materials };
}

/** One committee member's brief for the deal drawer. NOT_FOUND when the deal is not visible. */
export async function getMemberBrief(
  user: SessionUser,
  memberId: string,
): Promise<MemberBriefView> {
  const { member, opp, brief, materials } = await loadBrief(user, memberId);
  return {
    memberId: member.id,
    opportunityId: opp.id,
    contactId: member.contact.id,
    name: `${member.contact.firstName} ${member.contact.lastName}`.trim(),
    firstName: member.contact.firstName,
    dealName: opp.name,
    role: member.role,
    stance: member.contact.stance,
    engaged: member.engaged,
    email: member.contact.email,
    phone: member.contact.phone,
    focus: brief.focus,
    points: brief.points,
    questions: brief.questions,
    objection: brief.objection,
    nextStep: brief.nextStep,
    materials: materials.slice(0, BRIEF_MATERIALS).map((m) => ({
      id: m.id,
      title: m.title,
      kind: m.kind,
      forRole: m.roles.includes(member.role),
    })),
    canSend: canEditRecord(user, opp),
  };
}

/** Brutus's wording is kept only when it sticks to the brief's facts and stays short. */
export function acceptBriefMessage(reply: string, facts: readonly string[]) {
  return checkFacts(reply, {
    texts: [...facts],
    numbers: [],
    ownProducts: [],
    catalogue: [],
    limits: { maxChars: 900, maxSentences: 7 },
  });
}

function draftRequest(
  user: SessionUser,
  memberId: string,
  input: BriefInput,
  brief: MemberBrief,
  material: string | null,
  regenerate: boolean,
) {
  const facts = briefFacts(input, brief, material);
  const prompt = briefPrompt(facts, user.name ?? "");
  return {
    kind: "ROLE_BRIEF" as const,
    refId: `${memberId}:${material ?? "none"}`,
    prompt,
    task: { kind: "draft" as const, instructions: prompt },
    fallback: briefFallbackMessage(input, material, user.name ?? ""),
    accept: (reply: string) => acceptBriefMessage(reply, facts),
    regenerate,
  };
}

/**
 * A short message to one committee member, written to their role: Brutus words the brief, or the
 * template message when Brutus can't be used. Cached per member and material.
 */
export async function draftBriefMessage(
  user: SessionUser,
  memberId: string,
  raw: unknown,
  deps: Partial<NarrativeDeps> = {},
): Promise<BriefDraft> {
  const parsed = briefDraftSchema.safeParse(raw ?? {});
  if (!parsed.success) throw validationError(parsed.error);
  const { member, input, brief, materials } = await loadBrief(user, memberId);
  const material = parsed.data.materialId
    ? (materials.find((m) => m.id === parsed.data.materialId)?.title ?? null)
    : null;
  const out = await generateNarrativeResult(
    user.organisationId,
    draftRequest(user, member.id, input, brief, material, parsed.data.regenerate),
    { timeoutMs: DRAFT_TIMEOUT_MS, ...deps },
  );
  return { text: out.text, source: out.template ? "template" : "ai" };
}
