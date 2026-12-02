import "server-only";

import { tenantDb } from "./tenant-db";
import {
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
const fetchTransport: Transport = async ({ url, apiKey, body, timeoutMs }) => {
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
  const db = tenantDb(organisationId);
  return {
    async find(kind: NarrativeKind, prompt: string): Promise<StoredNarrative | null> {
      const hit = await db.aiArtifact.findFirst({
        where: { kind, prompt },
        orderBy: { createdAt: "desc" },
        select: { refId: true, prompt: true, output: true, model: true },
      });
      return hit ? { ...hit, kind } : null;
    },
    async save(row: StoredNarrative): Promise<void> {
      // One row per thing described: a new text for the same refId replaces the old one.
      await db.$transaction([
        db.aiArtifact.deleteMany({ where: { kind: row.kind, refId: row.refId } }),
        db.aiArtifact.create({ data: row }),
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
): Promise<NarrativeResult> {
  return narrate(request, { ...defaultDeps(organisationId), ...deps });
}

/** `generateNarrativeResult`, returning only the text. */
export async function generateNarrative(
  organisationId: string,
  request: NarrativeRequest,
  deps: Partial<NarrativeDeps> = {},
): Promise<string> {
  return (await generateNarrativeResult(organisationId, request, deps)).text;
}
