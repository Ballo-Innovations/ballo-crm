import "server-only";

import type { Plan } from "@prisma/client";
import type { z } from "zod";

import { db } from "./db";
import {
  AI_CALL_KIND,
  classify,
  extract,
  type Classification,
  type ExtractionDeps,
  type ExtractionSchema,
  type Extraction,
} from "./extraction-client";
import { leadAllowance, planAllows } from "./plans";
import { tenantDb } from "./tenant-db";
import {
  BRUTUS_PRODUCT_ID,
  narrate,
  type NarrativeDeps,
  type NarrativeKind,
  type NarrativeRequest,
  type NarrativeResult,
  type StoredNarrative,
  type Transport,
} from "./narrative-client";

export type { NarrativeRequest, NarrativeResult } from "./narrative-client";

/** The real transport: one JSON POST with the Bearer key, aborted at the timeout. */
export const fetchTransport: Transport = async ({ url, apiKey, body, timeoutMs }) => {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

/**
 * The cache: `AiArtifact` rows, keyed by the kind plus the prompt, per organisation. A prompt
 * carries a customer's own figures, so one organisation never reads another's cached text.
 */
const artifactStore = (organisationId: string): NarrativeDeps["store"] => {
  const store = tenantDb(organisationId);
  return {
    async find(kind: NarrativeKind, prompt: string): Promise<StoredNarrative | null> {
      const hit = await store.aiArtifact.findFirst({
        where: { kind, prompt },
        orderBy: { createdAt: "desc" },
        select: { refId: true, prompt: true, output: true, model: true },
      });
      return hit ? { ...hit, kind } : null;
    },
    async save(row: StoredNarrative): Promise<void> {
      // One row per thing described: a new text for the same refId replaces the old one.
      await store.$transaction([
        store.aiArtifact.deleteMany({ where: { kind: row.kind, refId: row.refId } }),
        store.aiArtifact.create({ data: row }),
      ]);
    },
  };
};

function defaultDeps(organisationId: string): NarrativeDeps {
  return {
    env: {
      url: process.env.BRUTUS_API_URL || undefined,
      apiKey: process.env.BRUTUS_API_KEY || undefined,
    },
    transport: fetchTransport,
    store: artifactStore(organisationId),
    warn: (message) => process.stderr.write(`${message}\n`),
  };
}

/**
 * The only entry point to the LLM: Brutus, the Ballo AI hub (`POST {BRUTUS_API_URL}/brutus/v1/tasks`,
 * `Authorization: Bearer {BRUTUS_API_KEY}`), server-side. Narration only: scores and
 * recommendations are computed by rules, never by the model (ADR-002). Every accepted reply is
 * cached in `AiArtifact`, so a repeat makes no call. Never throws: with `BRUTUS_API_KEY` unset,
 * or on any Brutus error, timeout (5 s) or rejected reply, it returns the fallback.
 * Tests pass `deps` (a fake transport and environment); nothing else should.
 */
export async function generateNarrativeResult(
  organisationId: string,
  request: NarrativeRequest,
  deps: Partial<NarrativeDeps> = {},
  opts: { everyPlan?: boolean } = {},
): Promise<NarrativeResult> {
  // Wording by Brutus is part of the Growth plan and up (src/lib/plans.ts); below that the
  // template is the product. `everyPlan` is for the onboarding draft, which every plan gets.
  if (!opts.everyPlan && !(await planAllowsAi(organisationId))) {
    return { text: request.fallback, source: "fallback", template: true };
  }
  return narrate(request, { ...defaultDeps(organisationId), ...deps });
}

async function planAllowsAi(organisationId: string): Promise<boolean> {
  const plan = await planOf(organisationId);
  return plan !== null && planAllows(plan, "ai");
}

async function planOf(organisationId: string): Promise<Plan | null> {
  const org = await db.organisation.findUnique({
    where: { id: organisationId },
    select: { plan: true },
  });
  return org?.plan ?? null;
}

/** `generateNarrativeResult`, returning only the text. */
export async function generateNarrative(
  organisationId: string,
  request: NarrativeRequest,
  deps: Partial<NarrativeDeps> = {},
  opts: { everyPlan?: boolean } = {},
): Promise<string> {
  return (await generateNarrativeResult(organisationId, request, deps, opts)).text;
}

// ---------------------------------------------------------------------------------------------
// Extraction and classification (E13-06)
// ---------------------------------------------------------------------------------------------

/**
 * Brutus reads for the lead engine per organisation per UTC day (lead engine spec, section 8).
 * Read from the plan's lead allowance in src/lib/plans.ts, the single source.
 */
export const AI_CALLS_PER_DAY: Record<Plan, number> = {
  STARTER: leadAllowance("STARTER").aiCalls,
  GROWTH: leadAllowance("GROWTH").aiCalls,
  ENTERPRISE: leadAllowance("ENTERPRISE").aiCalls,
};

/** The start of today in UTC: the daily allowance resets at midnight UTC. */
export function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * The cache: `AiArtifact` rows of kind `EXTRACT:<kind>` or `CLASSIFY:<kind>`, keyed by a hash
 * of the input (kept in `prompt`; the text itself is not stored). Per organisation through
 * tenantDb, so one organisation is never answered with another's result. The allowance: one
 * `AI_CALL` row per call to Brutus, counted since midnight UTC.
 */
function extractionDeps(organisationId: string, plan: Plan, now: () => Date): ExtractionDeps {
  const store = tenantDb(organisationId);
  return {
    env: {
      url: process.env.BRUTUS_API_URL || undefined,
      apiKey: process.env.BRUTUS_API_KEY || undefined,
    },
    transport: fetchTransport,
    store: {
      async find(kind, key) {
        const hit = await store.aiArtifact.findFirst({
          where: { kind, prompt: key },
          orderBy: { createdAt: "desc" },
          select: { output: true },
        });
        return hit?.output ?? null;
      },
      async save({ kind, refId, key, output, model }) {
        await store.$transaction([
          store.aiArtifact.deleteMany({ where: { kind, prompt: key } }),
          store.aiArtifact.create({ data: { kind, refId, prompt: key, output, model } }),
        ]);
      },
    },
    budget: {
      async take(label) {
        const used = await store.aiArtifact.count({
          where: { kind: AI_CALL_KIND, createdAt: { gte: startOfUtcDay(now()) } },
        });
        if (used >= AI_CALLS_PER_DAY[plan]) return false;
        await store.aiArtifact.create({
          data: { kind: AI_CALL_KIND, refId: label, prompt: "", output: "", model: "brutus" },
        });
        return true;
      },
    },
    warn: (message) => process.stderr.write(`${message}\n`),
  };
}

type ExtractionOptions = { now?: () => Date };

/** Null without running anything when the plan has no AI: the caller runs its rules. */
async function aiDeps(
  organisationId: string,
  deps: Partial<ExtractionDeps>,
  opts: ExtractionOptions,
): Promise<ExtractionDeps | null> {
  const plan = await planOf(organisationId);
  if (plan === null || !planAllows(plan, "ai")) return null;
  return { ...extractionDeps(organisationId, plan, opts.now ?? (() => new Date())), ...deps };
}

/**
 * Structured values read from a page, document or message by Brutus (`crm-extract`), each kept
 * only when it is in the text, with the quote it came from (`acceptExtraction`). Cached per
 * organisation by kind and input hash, so a repeat makes no call. Returns null, and never
 * throws, when the plan has no AI, the daily allowance is used up, `BRUTUS_API_KEY` is unset,
 * or on any error, timeout, unreadable or refused reply: the caller then runs its rules.
 * Tests pass `deps` (`createFakeBrutus` in `src/lib/fake-brutus.ts`); nothing else should.
 */
export async function extractStructured<S extends ExtractionSchema>(
  organisationId: string,
  request: { kind: string; schema: S; source: string; refId: string },
  deps: Partial<ExtractionDeps> = {},
  opts: ExtractionOptions = {},
): Promise<Extraction<z.infer<S>> | null> {
  try {
    const ready = await aiDeps(organisationId, deps, opts);
    return ready ? await extract(request, ready) : null;
  } catch {
    return null;
  }
}

/**
 * One of `labels` for the text, with the words that decided it, by Brutus (`crm-extract`,
 * mode "classify"). Same rules as `extractStructured`: null means the caller's rules decide.
 */
export async function classifyText<L extends string>(
  organisationId: string,
  request: { kind: string; labels: readonly L[]; text: string; refId: string },
  deps: Partial<ExtractionDeps> = {},
  opts: ExtractionOptions = {},
): Promise<Classification<L> | null> {
  try {
    const ready = await aiDeps(organisationId, deps, opts);
    return ready ? await classify(request, ready) : null;
  } catch {
    return null;
  }
}

/** A person read off a business card photo by Brutus (`contact-extract` with images). */
export type CardContact = {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  company?: string;
  jobTitle?: string;
};

/** Reading an image goes through a vision model first: it gets longer than text extraction. */
export const CARD_TIMEOUT_MS = 25_000;

/** One contact of a `contact-extract` reply, or null when it has no name, email or phone. */
function cardOf(raw: unknown): CardContact | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  const s = (v: unknown) =>
    typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : undefined;
  const custom = (c.customFields ?? {}) as Record<string, unknown>;
  const out: CardContact = {
    firstName: s(c.firstName),
    lastName: s(c.lastName),
    email: s(c.email),
    phone: s(c.phoneNumber),
    company: s(custom.company),
    jobTitle: s(custom.jobTitle),
  };
  return out.email || out.phone || out.firstName ? out : null;
}

/** Every contact in a `contact-extract` reply (several cards, a sign-in sheet). Pure. */
export function readCardsReply(body: unknown): CardContact[] {
  if (!body || typeof body !== "object") return [];
  const { success, data } = body as { success?: unknown; data?: { contacts?: unknown } | null };
  if (success !== true || !data || !Array.isArray(data.contacts)) return [];
  return data.contacts.flatMap((c) => {
    const card = cardOf(c);
    return card ? [card] : [];
  });
}

/** The first contact in a `contact-extract` reply, or null. Pure; exported for tests. */
export function readCardReply(body: unknown): CardContact | null {
  if (!body || typeof body !== "object") return null;
  const { success, data } = body as { success?: unknown; data?: { contacts?: unknown } | null };
  if (success !== true || !data || !Array.isArray(data.contacts)) return null;
  return cardOf(data.contacts[0]);
}

/**
 * The person on a business card photo (a `data:image/...` URL), read by Brutus. Null, never a
 * throw, when the plan has no AI, the allowance is used up, the key is unset, or Brutus fails or
 * finds nobody: the caller then asks for the details another way. Not cached: photos differ.
 */
export async function readBusinessCard(
  organisationId: string,
  image: string,
  deps: Partial<ExtractionDeps> = {},
): Promise<CardContact | null> {
  try {
    const ready = await aiDeps(organisationId, deps, {});
    if (!ready) return null;
    const { url, apiKey } = ready.env;
    if (!url || !apiKey) return null;
    if (!(await ready.budget.take("card"))) return null;
    const res = await ready.transport({
      url: `${url.replace(/\/+$/, "")}/brutus/v1/tasks`,
      apiKey,
      timeoutMs: CARD_TIMEOUT_MS,
      body: {
        productId: BRUTUS_PRODUCT_ID,
        taskType: "contact-extract",
        payload: { images: [image] },
      },
    });
    if (res.status < 200 || res.status >= 300) {
      ready.warn(`[llm] card: Brutus answered ${res.status}`);
      return null;
    }
    return readCardReply(res.body);
  } catch (err) {
    process.stderr.write(`[llm] card: ${String(err)}\n`);
    return null;
  }
}

/**
 * Everyone on a photo (several business cards, a sign-in sheet), read by Brutus. Null, never a
 * throw, when Brutus cannot be asked or fails; an empty list when it found nobody.
 */
export async function readBusinessCards(
  organisationId: string,
  image: string,
  deps: Partial<ExtractionDeps> = {},
): Promise<CardContact[] | null> {
  try {
    const ready = await aiDeps(organisationId, deps, {});
    if (!ready) return null;
    const { url, apiKey } = ready.env;
    if (!url || !apiKey) return null;
    if (!(await ready.budget.take("cards"))) return null;
    const res = await ready.transport({
      url: `${url.replace(/\/+$/, "")}/brutus/v1/tasks`,
      apiKey,
      timeoutMs: CARD_TIMEOUT_MS,
      body: {
        productId: BRUTUS_PRODUCT_ID,
        taskType: "contact-extract",
        payload: { images: [image] },
      },
    });
    if (res.status < 200 || res.status >= 300) {
      ready.warn(`[llm] cards: Brutus answered ${res.status}`);
      return null;
    }
    return readCardsReply(res.body);
  } catch (err) {
    process.stderr.write(`[llm] cards: ${String(err)}\n`);
    return null;
  }
}

/** Transcribing a voice note runs a speech model: give it longer than text work. */
export const TRANSCRIBE_TIMEOUT_MS = 60_000;
/** A voice note of a few minutes; larger files are refused before any call. */
export const MAX_AUDIO_BYTES = 8 * 1024 * 1024;

/** The text in a `transcribe` reply, or null. Pure; exported for tests. */
export function readTranscriptReply(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const { success, data } = body as { success?: unknown; data?: { text?: unknown } | null };
  if (success !== true || !data || typeof data.text !== "string") return null;
  const text = data.text.trim();
  return text ? text : null;
}

/**
 * E21-09: the words in a voice note (a `data:audio/...` URL), transcribed by Brutus. Null, never
 * a throw, when the plan has no AI, the allowance is used up, the key is unset, or Brutus fails:
 * the person then types or pastes what was said. Not cached: recordings differ.
 */
export async function transcribeAudio(
  organisationId: string,
  audio: string,
  deps: Partial<ExtractionDeps> = {},
): Promise<string | null> {
  try {
    const ready = await aiDeps(organisationId, deps, {});
    if (!ready) return null;
    const { url, apiKey } = ready.env;
    if (!url || !apiKey) return null;
    if (!(await ready.budget.take("transcribe"))) return null;
    const res = await ready.transport({
      url: `${url.replace(/\/+$/, "")}/brutus/v1/tasks`,
      apiKey,
      timeoutMs: TRANSCRIBE_TIMEOUT_MS,
      body: { productId: BRUTUS_PRODUCT_ID, taskType: "transcribe", payload: { audio } },
    });
    if (res.status < 200 || res.status >= 300) {
      ready.warn(`[llm] transcribe: Brutus answered ${res.status}`);
      return null;
    }
    return readTranscriptReply(res.body);
  } catch (err) {
    process.stderr.write(`[llm] transcribe: ${String(err)}\n`);
    return null;
  }
}
