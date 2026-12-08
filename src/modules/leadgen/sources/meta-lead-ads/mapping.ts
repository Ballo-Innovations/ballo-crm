// leadgen source `meta-lead-ads` (E13-12): pure mapping, unit-tested in mapping.test.ts. Meta's
// leadgen callback only names the submitted form (`leadgen_id`); the answers come from the Graph
// API (graph.ts). This file reads both shapes and turns one form reply into an intake item.

import { LeadChannel } from "@prisma/client";
import { z } from "zod";

import type { IntakeItem } from "@/modules/pipeline/intake/types";

/** What one leadgen change in the callback names. */
export type LeadgenRef = {
  leadgenId: string;
  pageId: string | null;
  formId: string | null;
  adId: string | null;
  /** Unix seconds, as Meta sends it. */
  createdTime: number | null;
};

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function idOf(v: unknown): string | null {
  if (typeof v === "string" && v.trim()) return v.trim();
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

/**
 * The leadgen ids a Meta `page` callback carries, once each. Throws when the payload is not a
 * Meta callback at all (the receiver answers 400); changes of other fields are skipped.
 */
export function leadgenRefs(payload: unknown): LeadgenRef[] {
  const root = asRecord(payload);
  if (!root || !Array.isArray(root.entry)) {
    throw new Error("Not a Meta lead ads callback: no entry list.");
  }
  const out = new Map<string, LeadgenRef>();
  for (const rawEntry of root.entry) {
    const entry = asRecord(rawEntry);
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const rawChange of changes) {
      const change = asRecord(rawChange);
      if (change?.field !== "leadgen") continue;
      const value = asRecord(change.value);
      const leadgenId = idOf(value?.leadgen_id);
      if (!value || !leadgenId || out.has(leadgenId)) continue;
      const created = Number(value.created_time);
      out.set(leadgenId, {
        leadgenId,
        pageId: idOf(value.page_id) ?? idOf(entry?.id),
        formId: idOf(value.form_id),
        adId: idOf(value.ad_id),
        createdTime: Number.isFinite(created) && created > 0 ? created : null,
      });
    }
  }
  return [...out.values()];
}

/** The Graph API's lead (GET /<leadgen-id>), with the form's name added by the adapter. */
export const graphLeadSchema = z.object({
  id: z.string().min(1),
  created_time: z.string().optional(),
  ad_id: z.string().optional(),
  ad_name: z.string().optional(),
  adset_name: z.string().optional(),
  campaign_name: z.string().optional(),
  form_id: z.string().optional(),
  form_name: z.string().optional(),
  platform: z.string().optional(),
  is_organic: z.boolean().optional(),
  field_data: z
    .array(z.object({ name: z.string(), values: z.array(z.string()).default([]) }))
    .default([]),
});
export type GraphLead = z.output<typeof graphLeadSchema>;

type Role = "fullName" | "firstName" | "lastName" | "email" | "phone" | "company" | "message";

/**
 * Meta's standard question keys and the usual custom ones, by the lead field they fill. A
 * question's name is compared once lower-cased with everything but letters and digits as `_`.
 */
export const FIELD_ROLES: Readonly<Record<string, Role>> = {
  full_name: "fullName",
  name: "fullName",
  your_name: "fullName",
  first_name: "firstName",
  last_name: "lastName",
  email: "email",
  work_email: "email",
  email_address: "email",
  business_email: "email",
  phone_number: "phone",
  phone: "phone",
  work_phone_number: "phone",
  mobile_number: "phone",
  whatsapp_number: "phone",
  company_name: "company",
  company: "company",
  business_name: "company",
  organisation: "company",
  organization: "company",
  organisation_name: "company",
  organization_name: "company",
  message: "message",
  comments: "message",
  comment: "message",
  enquiry: "message",
  inquiry: "message",
  how_can_we_help: "message",
  how_can_we_help_you: "message",
  what_do_you_need: "message",
  what_are_you_looking_for: "message",
  details: "message",
};

/** "What do you need?" -> "what_do_you_need". */
export function questionKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** The field a question fills: the table, then a custom question that names one. */
export function fieldRole(name: string): Role | null {
  const key = questionKey(name);
  const known = FIELD_ROLES[key];
  if (known) return known;
  if (/(^|_)e?mail(_|$)/.test(key)) return "email";
  if (/(^|_)(phone|mobile|whatsapp)(_|$)/.test(key)) return "phone";
  if (/(^|_)(company|business)(_|$)/.test(key)) return "company";
  return null;
}

/** "how_many_sites?" -> "How many sites". */
export function questionLabel(name: string): string {
  const words = questionKey(name).replace(/_/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : name;
}

/** Spec section 4, the rows a lead form can earn. */
export const LEAD_AD_CONFIDENCE = {
  contactedUs: 60,
  namedOrganisation: 15,
  namedPersonWithContact: 10,
  noOrganisation: -30,
} as const;

const PLATFORM_LABEL: Readonly<Record<string, string>> = { fb: "Facebook", ig: "Instagram" };

/**
 * One Graph lead to an intake item: channel ADS, the leadgen id as channelRef, campaign from
 * the ad and form names, and every answer that fills no lead field kept on the notes.
 */
export function mapLeadAd(lead: GraphLead, ref?: LeadgenRef): IntakeItem {
  const found: Partial<Record<Role, string>> = {};
  const other: string[] = [];
  for (const field of lead.field_data) {
    const value = field.values
      .map((v) => v.trim())
      .filter(Boolean)
      .join(", ");
    if (!value) continue;
    const role = fieldRole(field.name);
    if (role && !found[role]) found[role] = value;
    else other.push(`- ${questionLabel(field.name)}: ${value}`);
  }
  const name =
    found.fullName ?? ([found.firstName, found.lastName].filter(Boolean).join(" ") || null);
  const platform = lead.platform ? PLATFORM_LABEL[lead.platform.toLowerCase()] : undefined;
  const message = [
    found.message ?? null,
    other.length ? `Other answers:\n${other.join("\n")}` : null,
    platform ? `Form on ${platform}.` : null,
  ]
    .filter((p): p is string => !!p)
    .join("\n\n");
  const campaign = [lead.ad_name, lead.form_name].filter((p) => p?.trim()).join(" / ");
  const company = found.company ?? null;
  const confidence =
    LEAD_AD_CONFIDENCE.contactedUs +
    (company ? LEAD_AD_CONFIDENCE.namedOrganisation : LEAD_AD_CONFIDENCE.noOrganisation) +
    (name && (found.email || found.phone) ? LEAD_AD_CONFIDENCE.namedPersonWithContact : 0);
  return {
    channel: LeadChannel.ADS,
    channelRef: lead.id,
    company,
    contactName: name,
    email: found.email ?? null,
    phone: found.phone ?? null,
    message: message || null,
    campaign: campaign || lead.campaign_name || null,
    confidence: Math.max(0, Math.min(100, confidence)),
    raw: {
      leadgenId: lead.id,
      formId: lead.form_id ?? ref?.formId ?? null,
      adId: lead.ad_id ?? ref?.adId ?? null,
      pageId: ref?.pageId ?? null,
      campaignName: lead.campaign_name ?? null,
      platform: lead.platform ?? null,
      createdTime: lead.created_time ?? null,
    },
  };
}

// ---------- Pending ids: fetches that failed, retried on the next run ----------

/** A leadgen id whose form could not be fetched yet. Kept in the source's config (`pending`). */
export const pendingLeadSchema = z.object({
  leadgenId: z.string().min(1),
  pageId: z.string().nullable().default(null),
  formId: z.string().nullable().default(null),
  adId: z.string().nullable().default(null),
  createdTime: z.number().nullable().default(null),
  attempts: z.number().int().min(0).default(0),
  lastError: z.string().default(""),
  firstSeenAt: z.string(),
});
export type PendingLead = z.output<typeof pendingLeadSchema>;

/** Meta keeps a lead for 90 days; a fetch still failing after this many tries is given up. */
export const MAX_FETCH_ATTEMPTS = 200;

/** The pending ids stored on the source's config; anything unreadable is dropped. */
export function pendingOf(config: unknown): PendingLead[] {
  const list = asRecord(config)?.pending;
  if (!Array.isArray(list)) return [];
  return list.flatMap((p) => {
    const parsed = pendingLeadSchema.safeParse(p);
    return parsed.success ? [parsed.data] : [];
  });
}

/** The config with this pending list, every other setting kept. */
export function withPending(
  config: unknown,
  pending: readonly PendingLead[],
): Record<string, unknown> {
  return { ...(asRecord(config) ?? {}), pending: [...pending] };
}

/** A failed fetch added to (or counted on) the pending list; null when it is given up. */
export function pendingAfterFailure(
  ref: LeadgenRef | PendingLead,
  error: string,
  now: Date,
): PendingLead | null {
  const before = "attempts" in ref ? ref : null;
  const attempts = (before?.attempts ?? 0) + 1;
  if (attempts >= MAX_FETCH_ATTEMPTS) return null;
  return {
    leadgenId: ref.leadgenId,
    pageId: ref.pageId,
    formId: ref.formId,
    adId: ref.adId,
    createdTime: ref.createdTime,
    attempts,
    lastError: error.slice(0, 300),
    firstSeenAt: before?.firstSeenAt ?? now.toISOString(),
  };
}
