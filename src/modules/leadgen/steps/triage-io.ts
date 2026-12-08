// leadgen triage (E13-28): the parts that call Brutus or write. Loaded by ./triage.ts only when a
// message needs triaging, so the step runner stays importable from plain unit tests.

import "server-only";

import { withAudit } from "@/lib/audit";
import { classifyText, extractStructured } from "@/lib/llm";
import { tenantDb } from "@/lib/tenant-db";
import { recomputeAccountEngagementScore } from "@/modules/engagement/mutations";
import { UNKNOWN_COMPANY } from "@/modules/pipeline/intake/service";
import { CHANNEL_LABEL } from "@/modules/pipeline/intake/types";

import { ENQUIRY_KIND, TRIAGE_KIND, TRIAGE_LABELS, enquirySchema } from "../ai/schemas";
import { serviceByRules, townByRules } from "../service";
import { MESSAGE_BODY_MAX, type Enrichment } from "../types";
import type { TriageDeps } from "./triage";
import type { StepContext, StepLead } from "./types";

/** Brutus's label and the words that decided it; null when the rules must decide. */
export function classifyMessage(
  text: string,
  lead: Readonly<StepLead>,
  ctx: StepContext,
  deps: TriageDeps,
) {
  return classifyText(
    ctx.organisationId,
    { kind: TRIAGE_KIND, labels: TRIAGE_LABELS, text, refId: lead.channel },
    deps.brutus,
  );
}

/** Company (Brutus only), town and service (Brutus, then rules) from a sales enquiry. */
export async function readEnquiry(
  text: string,
  lead: Readonly<StepLead>,
  ctx: StepContext,
  deps: TriageDeps,
): Promise<{ enrichment: Enrichment; company?: string }> {
  const at = ctx.now.toISOString();
  const read = await extractStructured(
    ctx.organisationId,
    { kind: ENQUIRY_KIND, schema: enquirySchema, source: text, refId: lead.channel },
    deps.brutus,
  );
  const found: Partial<Record<"company" | "town" | "service", { value: string; quote: string }>> =
    {};
  for (const field of ["company", "town", "service"] as const) {
    const f = read?.fields[field];
    if (f?.value) found[field] = { value: f.value, quote: f.quote };
  }
  if (!found.town) {
    const profile = await ctx.db.leadProfile.findFirst({ select: { towns: true } });
    found.town = townByRules(text, profile?.towns ?? []) ?? undefined;
  }
  if (!found.service) {
    const products = await ctx.db.product.findMany({ select: { code: true, name: true } });
    found.service = serviceByRules(text, products) ?? undefined;
  }
  const enrichment: Enrichment = {};
  for (const [field, v] of Object.entries(found)) {
    if (v) enrichment[field] = { value: v.value, quote: v.quote, at };
  }
  const company =
    found.company && lead.company === UNKNOWN_COMPANY ? found.company.value : undefined;
  return { enrichment, ...(company && { company }) };
}

/** Support from a known account: the message goes on the account's timeline, audited. */
export async function logOnAccount(
  accountId: string,
  text: string,
  quote: string | null,
  lead: Readonly<StepLead>,
  ctx: StepContext,
) {
  await withAudit(
    {
      actor: null,
      organisationId: ctx.organisationId,
      entity: "EngagementEvent",
      entityId: (e: { id: string }) => e.id,
      action: "CREATE",
      after: (e: unknown) => e,
    },
    () =>
      tenantDb(ctx.organisationId).$transaction(async (tx) => {
        const created = await tx.engagementEvent.create({
          data: {
            accountId,
            type: "NOTE",
            title: `Support request by ${CHANNEL_LABEL[lead.channel]}`,
            body: text.slice(0, MESSAGE_BODY_MAX),
            occurredAt: ctx.now,
            createdById: ctx.actorId,
            meta: { source: "lead-triage", channel: lead.channel, quote },
          },
        });
        await recomputeAccountEngagementScore(tx, accountId, { now: ctx.now });
        return created;
      }),
  );
}
