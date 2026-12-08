// onboarding module - the "Just talk" setup chat's reads and writes. Each turn: role check ->
// zod parse -> read -> withAudit save to Organisation.onboardingStep / onboardingDraft, so a
// reload resumes where it was.
//
// Brutus does the thinking, on every plan: it drafts the whole workspace from the first
// description, makes any change the admin asks for in their own words, and re-reads the setup
// against their website. The rules in chat-service.ts only take the commands that need no
// thinking (undo, "rename X to Y", the pills) and stand in when Brutus is not there.

import "server-only";

import { Prisma } from "@prisma/client";
import { z } from "zod";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { assertCan, can } from "@/lib/rbac";
import { parseInput } from "@/lib/validation";
import { fetchPage } from "@/modules/integrations/web/fetch-page";
import { webSearch } from "@/modules/integrations/web/search";
import type { FetchResult, SearchResult } from "@/modules/integrations/web/types";

import {
  applyIntent,
  initialChat,
  MAX_TURN_TEXT,
  parseIntent,
  readChat,
  setupChecklist,
  setupOf,
  stepName,
  toOnboardingInput,
  withUserMessage,
  type ChatState,
  type SetupChecklist,
  type Intent,
  type TurnContext,
} from "./chat-service";
import { brutusSetup, completeOnboarding } from "./mutations";
import { buildRevisePrompt, buildSetupPrompt, MAX_SITE_TEXT } from "./service";
import type { Setup } from "./types";

const turnSchema = z.object({
  text: z
    .string({ error: "Type a reply." })
    .trim()
    .min(1, "Type a reply.")
    .transform((t) => t.slice(0, MAX_TURN_TEXT)),
});

/** Searches of the organisation's own site while it is being set up, whatever its plan. */
const SETUP_SEARCHES_PER_DAY = 6;
/** Pages read beside the home page. */
const SITE_EXTRA_PAGES = 2;

export type ChatDeps = {
  fetch: (organisationId: string, url: string) => Promise<FetchResult>;
  /** Pages of one site that say what the organisation offers; empty when search is not there. */
  search: (organisationId: string, host: string) => Promise<SearchResult[]>;
  /** Brutus: a prompt in, a whole setup out; null when it cannot help. */
  draft: (
    org: { id: string; currency: string },
    prompt: string,
    description: string,
  ) => Promise<{ setup: Setup; say?: string } | null>;
};

const defaultDeps: ChatDeps = {
  fetch: fetchPage,
  search: async (organisationId, host) => {
    const found = await webSearch(organisationId)(
      `site:${host} programmes OR courses OR services OR products OR about`,
      { limit: 6 },
      { scope: `setup:${organisationId}`, dailyLimit: SETUP_SEARCHES_PER_DAY },
    );
    return found.results;
  },
  draft: (org, prompt, description) => brutusSetup(org, prompt, description),
};

async function orgOf(user: SessionUser) {
  const org = await platformDb.organisation.findUnique({
    where: { id: user.organisationId },
    select: {
      id: true,
      name: true,
      onboardedAt: true,
      currency: true,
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

/**
 * The saved conversation of an organisation that is not set up yet, for any of its members: the
 * app uses its words and stages until Enter saves the real ones. Null once it is set up or
 * before anything was said. Read only.
 */
export async function getUnfinishedDraft(user: SessionUser): Promise<unknown> {
  const org = await orgOf(user);
  if (org.onboardedAt) return null;
  return org.onboardingDraft ?? null;
}

/**
 * The readable text of the organisation's site: its home page, and up to two more of its own
 * pages that a search of the site says are about what it offers. Null when the home page cannot
 * be read. Never throws.
 */
async function readSite(
  orgId: string,
  url: string,
  deps: ChatDeps,
): Promise<{ host: string; text: string } | null> {
  try {
    const home = await deps.fetch(orgId, url.startsWith("http") ? url : `https://${url}`);
    if (!home.ok || !home.page.text.trim()) return null;
    const host = new URL(home.page.finalUrl || url).host.replace(/^www\./, "");
    const parts = [home.page.text.trim()];
    const seen = new Set([home.page.finalUrl, home.page.url, url].map(bare));
    const more = (await deps.search(orgId, host).catch(() => []))
      .map((r) => r.url)
      .filter((u) => hostOf(u) === host && !seen.has(bare(u)))
      .slice(0, SITE_EXTRA_PAGES);
    const pages = await Promise.all(more.map((u) => deps.fetch(orgId, u).catch(() => null)));
    for (const page of pages)
      if (page?.ok && page.page.text.trim()) parts.push(page.page.text.trim());
    const each = Math.floor(MAX_SITE_TEXT / parts.length);
    return { host, text: parts.map((t) => t.slice(0, each)).join("\n\n") };
  } catch {
    return null;
  }
}

const bare = (u: string) => u.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/+$/, "");
function hostOf(u: string): string | null {
  try {
    return new URL(u).host.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/**
 * True when what the admin said is for Brutus to work out: anything the rules could not place,
 * a change of kind, and (once Brutus has drafted the setup) a loose "add ..." that could mean
 * a group, an offering or a stage.
 */
function forBrutus(intent: Intent, s: ChatState): boolean {
  if (s.step === 0) return false;
  if (intent.type === "unclear" || intent.type === "unknownKind") return true;
  if (intent.type === "setKind") return true;
  return intent.type === "setGroups" && s.ai !== null && s.pending !== "group";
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
  const profile = (industry: string) => ({ company: org.name, industry, currency: org.currency });

  let intent = parseIntent(text, before);
  let industry: string | undefined;
  if (before.step === 0 && /^(something else|other|none of (these|those|them))$/i.test(text)) {
    // Not a description yet: ask for one in their own words.
    intent = { type: "ask", topic: "kind" };
  } else if (before.step === 0 && (intent.type === "setKind" || intent.type === "unknownKind")) {
    // The description: Brutus drafts the whole workspace from it.
    const drafted = await d.draft(org, buildSetupPrompt(profile(text)), text);
    if (drafted) {
      intent = { type: "draft", setup: drafted.setup };
      industry = text;
    }
  } else if (intent.type === "setWebsite" && before.step > 0) {
    // The website: Brutus re-reads the setup against what the site says.
    const site = await readSite(org.id, intent.url, d);
    const current = setupOf(before);
    const revised =
      site && current
        ? await d.draft(
            org,
            buildRevisePrompt({ profile: profile(before.desc), setup: current, site }),
            before.desc,
          )
        : null;
    if (revised) intent = { type: "revise", setup: revised.setup, site: intent.url };
  } else if (forBrutus(intent, before)) {
    const current = setupOf(before);
    const revised = current
      ? await d.draft(
          org,
          buildRevisePrompt({ profile: profile(before.desc), setup: current, ask: text }),
          before.desc,
        )
      : null;
    if (revised) {
      intent = {
        type: "revise",
        setup: revised.setup,
        ...(revised.say ? { say: revised.say } : {}),
      };
    }
  }
  const after = applyIntent(withUserMessage(before, text), intent, ctx);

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
          // What it said it does, kept for Settings' "Set up with Brutus" and the lead engine.
          ...(industry ? { industry: industry.slice(0, 600) } : {}),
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
