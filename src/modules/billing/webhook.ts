// billing module - paying for a plan (E12-10).
//
// The provider's callback: POST /api/v1/webhooks/lipila?org=<slug>. Lipila's callback format and
// whether it is signed are unverified (see adapters/lipila). So:
//   1. When LIPILA_WEBHOOK_SECRET is set, the Standard Webhooks signature must verify (401 if
//      not). When it is blank there is nothing to verify against.
//   2. Either way the body is only a hint: it names a referenceId, and the provider is asked for
//      that payment's status before anything is marked paid (`settleByReference`). A forged
//      callback can at most make us ask Lipila about one of our own payments.
// A missing or suspended organisation is answered like a bad signature. A read-only one is
// served: paying is how it gets out of read-only.

import "server-only";

import { organisationIdForSlug } from "@/lib/organisation";
import { prismaLogWriter } from "@/modules/integrations/log";
import {
  verifyLipilaSignature,
  type LipilaSignatureHeaders,
} from "@/modules/integrations/adapters/lipila/webhook";
import { LOG_ADAPTER, LOG_DIRECTION, LOG_STATUS } from "@/modules/integrations/types";

import { settleCollectionByReference } from "@/modules/payments/mutations";

import { settleByReference, type BillingDeps } from "./mutations";

export type CallbackRequest = {
  rawBody: string;
  headers: LipilaSignatureHeaders;
  slug: string | null;
};

export type CallbackResponse = {
  status: 200 | 400 | 401 | 404;
  body: Record<string, unknown>;
};

const UNAUTHENTICATED: CallbackResponse = {
  status: 401,
  body: { error: { code: "UNAUTHENTICATED", message: "Invalid or missing signature." } },
};

/** The referenceId a callback names, or null. Nothing else in it is used. */
export function callbackReference(rawBody: string): string | null {
  try {
    const body = JSON.parse(rawBody) as unknown;
    if (typeof body !== "object" || body === null) return null;
    const rec = body as Record<string, unknown>;
    const data = (typeof rec.data === "object" && rec.data !== null ? rec.data : rec) as Record<
      string,
      unknown
    >;
    const ref = data.referenceId ?? rec.referenceId;
    return typeof ref === "string" && /^[\w-]{1,64}$/.test(ref) ? ref : null;
  } catch {
    return null;
  }
}

export async function handleLipilaCallback(
  req: CallbackRequest,
  opts: { secret?: string; now?: Date; deps?: BillingDeps } = {},
): Promise<CallbackResponse> {
  if (opts.secret && !verifyLipilaSignature(req.headers, req.rawBody, opts.secret, opts.now)) {
    return UNAUTHENTICATED;
  }
  const organisationId = await organisationIdForSlug(req.slug);
  if (!organisationId) return UNAUTHENTICATED;

  const reference = callbackReference(req.rawBody);
  const log = prismaLogWriter(organisationId);
  if (!reference) {
    return { status: 400, body: { error: { code: "VALIDATION", message: "No referenceId." } } };
  }
  const deps = { ...opts.deps, now: opts.now ?? opts.deps?.now };
  // A plan payment first; otherwise a payment collected from one of the organisation's own
  // customers (E21-15). References never collide: each kind has its own prefix.
  const settled =
    (await settleByReference(organisationId, reference, deps)) ??
    (await settleCollectionByReference(organisationId, reference, deps));
  await log({
    adapter: LOG_ADAPTER.payments,
    direction: LOG_DIRECTION.in,
    status: settled ? LOG_STATUS.ok : LOG_STATUS.failed,
    payload: {
      op: "callback",
      provider: "lipila",
      reference,
      signed: Boolean(opts.secret),
      outcome: settled?.status ?? "UNKNOWN_PAYMENT",
    },
  }).catch(() => null);
  if (!settled) {
    return { status: 404, body: { error: { code: "NOT_FOUND", message: "Unknown payment." } } };
  }
  return { status: 200, body: { received: true, status: settled.status } };
}
