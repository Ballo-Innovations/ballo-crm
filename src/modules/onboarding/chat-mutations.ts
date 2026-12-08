// onboarding module - the "Just talk" setup chat's reads and writes. Each turn: role check ->
// zod parse -> read (rules, then Brutus when the rules cannot tell) -> withAudit save to
// Organisation.onboardingStep / onboardingDraft, so a reload resumes where it was.

import "server-only";

import { Prisma } from "@prisma/client";
import { z } from "zod";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { extractStructured } from "@/lib/llm";
import { assertCan, can } from "@/lib/rbac";
import { parseInput } from "@/lib/validation";
import { PACKS } from "@/modules/industry/packs";
import { fetchPage } from "@/modules/integrations/web/fetch-page";
import type { FetchResult } from "@/modules/integrations/web/types";

import {
  applyIntent,
  initialChat,
  MAX_TURN_TEXT,
  parseIntent,
  readChat,
  setupChecklist,
  stepName,
  toOnboardingInput,
  withUserMessage,
  type ChatState,
  type SetupChecklist,
  type Intent,
  type TurnContext,
} from "./chat-service";
import { completeOnboarding } from "./mutations";

export const CHAT_INTENT_KIND = "ONBOARDING_CHAT_INTENT";
export const CHAT_PRODUCTS_KIND = "ONBOARDING_SITE_PRODUCTS";

const turnSchema = z.object({
  text: z
    .string({ error: "Type a reply." })
    .trim()
    .min(1, "Type a reply.")
    .transform((t) => t.slice(0, MAX_TURN_TEXT)),
});

const ACTIONS = [
  "setKind",
  "rename",
  "addStage",
  "remove",
  "setGroups",
  "setWebsite",
  "noWebsite",
  "undo",
  "unclear",
] as const;

/** What Brutus reads out of a message the rules could not place. Flat, as extraction needs. */
const aiIntentSchema = z.object({
  action: z.enum(ACTIONS).describe("What the person wants to do with their workspace setup."),
  kind: z
    .enum(PACKS.map((p) => p.key) as [string, ...string[]])
    .optional()
    .describe("For setKind: the kind of organisation."),
  name: z.string().optional().describe("The stage, group or product they name."),
  newName: z.string().optional().describe("For rename: the new name."),
  after: z.string().optional().describe("For addStage: the stage it goes after."),
  before: z.string().optional().describe("For addStage: the stage it goes before."),
  groups: z
    .array(z.string())
    .optional()
    .describe("For setGroups: the groups of people they serve."),
  website: z.string().optional().describe("For setWebsite: the web address."),
});

const siteProductsSchema = z.object({
  products: z
    .array(z.string())
    .optional()
    .describe("Names of the programmes, services or products this organisation offers, at most 8."),
});

export type ChatDeps = {
  fetch: (organisationId: string, url: string) => Promise<FetchResult>;
  extract: typeof extractStructured;
};
const defaultDeps: ChatDeps = { fetch: fetchPage, extract: extractStructured };

async function orgOf(user: SessionUser) {
  const org = await platformDb.organisation.findUnique({
    where: { id: user.organisationId },
    select: {
      id: true,
      name: true,
      onboardedAt: true,
      onboardingStep: true,
      onboardingDraft: true,
    },
  });
  if (!org) throw new AppError("NOT_FOUND", "That organisation isn't available.");
  return org;
}

function contextOf(user: SessionUser, company: string): TurnContext {
  return { company, firstName: user.name.split(" ")[0] ?? "" };
}

/** The saved conversation, or a new one. ADMIN only. */
export async function getChat(user: SessionUser): Promise<ChatState> {
  assertCan(user, "admin.manage");
  const org = await orgOf(user);
  return readChat(org.onboardingDraft) ?? initialChat(contextOf(user, org.name));
}

/**
 * The dock's "almost set up" checklist (D2), from the saved conversation. Null for anyone but an
 * admin, and once the organisation is set up: then there is nothing to finish.
 */
export async function getSetupChecklist(user: SessionUser): Promise<SetupChecklist | null> {
  if (!can(user, "admin.manage")) return null;
  const org = await orgOf(user);
  if (org.onboardedAt) return null;
  return setupChecklist(org.onboardingDraft);
}

/** Brutus's reading of a message the rules could not place; null when Brutus is not there. */
async function aiIntent(orgId: string, text: string, deps: ChatDeps): Promise<Intent | null> {
  const got = await deps.extract(orgId, {
    kind: CHAT_INTENT_KIND,
    schema: aiIntentSchema,
    source: text,
    refId: orgId,
  });
  const v = got?.values;
  if (!v?.action) return null;
  switch (v.action) {
    case "setKind":
      return v.kind ? { type: "setKind", pack: v.kind } : null;
    case "rename":
      return v.name && v.newName ? { type: "rename", from: v.name, to: v.newName } : null;
    case "addStage":
      return v.name
        ? {
            type: "addStage",
            name: v.name,
            ...(v.after ? { after: v.after } : {}),
            ...(v.before ? { before: v.before } : {}),
          }
        : null;
    case "remove":
      return v.name ? { type: "remove", name: v.name } : null;
    case "setGroups":
      return v.groups?.length ? { type: "setGroups", groups: v.groups } : null;
    case "setWebsite":
      return v.website ? { type: "setWebsite", url: v.website } : null;
    case "noWebsite":
      return { type: "noWebsite" };
    case "undo":
      return { type: "undo" };
    default:
      return null;
  }
}

/** Product names read off the website, or null when it could not be read. Never throws. */
async function siteProducts(orgId: string, url: string, deps: ChatDeps): Promise<string[] | null> {
  try {
    const page = await deps.fetch(orgId, url.startsWith("http") ? url : `https://${url}`);
    if (!page.ok) return null;
    const got = await deps.extract(orgId, {
      kind: CHAT_PRODUCTS_KIND,
      schema: siteProductsSchema,
      source: page.page.text.slice(0, 20_000),
      refId: page.page.contentHash,
    });
    const names = (got?.values.products ?? [])
      .map((p) => p.trim())
      .filter((p) => p && p.length <= 40);
    return names.length ? [...new Set(names)].slice(0, 8) : null;
  } catch {
    return null;
  }
}

/** One message from the admin: read it, apply it, save the conversation. ADMIN only. */
export async function chatTurn(
  user: SessionUser,
  raw: unknown,
  deps: Partial<ChatDeps> = {},
): Promise<ChatState> {
  assertCan(user, "admin.manage");
  const { text } = parseInput(turnSchema, raw);
  const d = { ...defaultDeps, ...deps };
  const org = await orgOf(user);
  if (org.onboardedAt) throw new AppError("CONFLICT", "This workspace is already set up.");
  const ctx = contextOf(user, org.name);
  const before = readChat(org.onboardingDraft) ?? initialChat(ctx);

  let intent = parseIntent(text, before);
  if (intent.type === "unclear" || intent.type === "unknownKind") {
    intent = (await aiIntent(org.id, text, d)) ?? intent;
  }
  const products =
    intent.type === "setWebsite" ? await siteProducts(org.id, intent.url, d) : undefined;
  const after = applyIntent(withUserMessage(before, text), intent, {
    ...ctx,
    siteProducts: products,
  });

  await withAudit(
    {
      actor: user,
      entity: "Organisation",
      entityId: org.id,
      action: "UPDATE",
      before: { onboardingStep: org.onboardingStep },
      after: { onboardingStep: stepName(after), intent: intent.type },
    },
    () =>
      platformDb.organisation.update({
        where: { id: org.id },
        data: {
          onboardingStep: stepName(after),
          onboardingDraft: JSON.parse(JSON.stringify(after)),
        },
      }),
  );
  return after;
}

/** "Enter": saves what the conversation set up, in one go, and clears the draft. ADMIN only. */
export async function finishChat(user: SessionUser, now: Date = new Date()): Promise<void> {
  assertCan(user, "admin.manage");
  const org = await orgOf(user);
  const state = readChat(org.onboardingDraft);
  const input = state && state.step === 3 ? toOnboardingInput(state) : null;
  if (!input) throw new AppError("VALIDATION", "Answer Brutus's questions first.");
  await completeOnboarding(user, input, now);
  await platformDb.organisation.update({
    where: { id: org.id },
    data: { onboardingStep: "done", onboardingDraft: Prisma.DbNull },
  });
}
