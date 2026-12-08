// leadgen module - the public side of intake links (E13-19): the page a partner opens and the
// referral it sends. No sign-in: the token is the secret, and its hash names the one organisation
// the link belongs to (ADR-005), so nothing the browser sends can point the lead elsewhere. Like
// the enquiry form it has a rate limit per caller and a honeypot. The partner only ever gets a
// thank you: never whether the company was already known, nor any other CRM data.

import "server-only";

import { intakeLinkForTokenHash } from "@/lib/organisation";
import { FORM_CLOSED_MESSAGE } from "@/lib/organisation-access";
import { fieldErrors } from "@/lib/validation";
import { ingestLead } from "@/modules/pipeline/intake/handler";
import { createRateLimiter, type RateLimiter } from "@/modules/pipeline/intake/service";
import type { EnquiryResult } from "@/modules/pipeline/intake/types";

import {
  hashLinkToken,
  linkState,
  looksLikeLinkToken,
  referralItem,
  referralSchema,
  type LinkState,
} from "./service";

/** The enquiry form's limit: 5 per 10 minutes per caller, in memory per process. */
const referralLimiter = createRateLimiter({ limit: 5, windowMs: 10 * 60_000 });

export const LINK_CLOSED_MESSAGE = "This link is no longer taking referrals.";

export type PublicLink =
  | { state: "UNKNOWN" }
  | {
      state: LinkState | "READ_ONLY";
      kind: "PARTNER" | "EVENT" | "WEBINAR";
      organisationName: string;
      label: string;
    };

/** What the public page may show about a link: its organisation's name and whether it is open. */
export async function publicIntakeLink(token: string, now = new Date()): Promise<PublicLink> {
  const link = looksLikeLinkToken(token)
    ? await intakeLinkForTokenHash(hashLinkToken(token))
    : null;
  if (!link) return { state: "UNKNOWN" };
  const state = linkState(link, now);
  return {
    state: state === "OPEN" && link.access === "READ_ONLY" ? "READ_ONLY" : state,
    kind: link.kind,
    organisationName: link.organisationName,
    label: link.label,
  };
}

/** A partner's referral through their link: a REFERRAL lead in the link's organisation. */
export async function submitReferral(
  raw: unknown,
  opts: { token: string; clientKey: string; now?: Date; limiter?: RateLimiter },
): Promise<EnquiryResult> {
  const now = opts.now ?? new Date();
  const limit = (opts.limiter ?? referralLimiter).hit(opts.clientKey, now.getTime());
  if (!limit.ok) {
    return {
      ok: false,
      code: "RATE_LIMITED",
      message: "You have sent a few already. Try again in a few minutes.",
    };
  }

  const link = looksLikeLinkToken(opts.token)
    ? await intakeLinkForTokenHash(hashLinkToken(opts.token))
    : null;
  if (!link || link.kind !== "PARTNER") {
    return { ok: false, code: "NOT_FOUND", message: "This link is not valid." };
  }
  if (linkState(link, now) !== "OPEN") {
    return { ok: false, code: "FORBIDDEN", message: LINK_CLOSED_MESSAGE };
  }
  if (link.access === "READ_ONLY") {
    return { ok: false, code: "FORBIDDEN", message: FORM_CLOSED_MESSAGE };
  }

  const parsed = referralSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      code: "VALIDATION",
      message: "Check the highlighted fields.",
      fields: fieldErrors(parsed.error),
    };
  }
  // A filled honeypot gets the same thanks as a person, so a bot learns nothing.
  if (parsed.data.website) return { ok: true };

  await ingestLead(referralItem(parsed.data, link), {
    actor: null,
    organisationId: link.organisationId,
    now,
  });
  return { ok: true };
}
