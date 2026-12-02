import "server-only";

// password-reset module - self-service password reset (public: rate-limited, not role-checked).
//
// Requesting a link always answers the same way, so it never tells whether an account exists.

import { withAudit } from "@/lib/audit";
import { pickMembership } from "@/lib/auth-session";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { hashPassword } from "@/lib/password";
import { parseInput } from "@/lib/validation";
import { appUrl } from "@/modules/contracts/links";
import { createRateLimiter, type RateLimiter } from "@/modules/integrations/email-inbound/service";
import { getAdapter } from "@/modules/integrations/registry";
import type { SafeAdapter } from "@/modules/integrations/types";

import {
  hashResetToken,
  newResetToken,
  resetExpiry,
  resetTokenState,
  type ResetTokenState,
} from "./service";
import { forgotPasswordSchema, resetPasswordSchema, type ResetRequestResult } from "./types";

type EmailSender = Pick<SafeAdapter<"email">, "send">;

export type ResetLimiters = { email: RateLimiter; ip: RateLimiter };

/**
 * 3 links per email and 10 requests per caller address in 15 minutes; per process, in memory
 * (security doc: "Rate-limit public routes (simple in-memory)"). The email count applies to
 * addresses with no account too, so being limited reveals nothing either.
 */
export const RESET_LIMITS = {
  email: { limit: 3, windowMs: 15 * 60_000 },
  ip: { limit: 10, windowMs: 15 * 60_000 },
} as const;

export function createResetLimiters(): ResetLimiters {
  return { email: createRateLimiter(RESET_LIMITS.email), ip: createRateLimiter(RESET_LIMITS.ip) };
}

const defaultLimiters = createResetLimiters();

type RequestDeps = {
  ip?: string;
  now?: Date;
  limiters?: ResetLimiters;
  /** Tests pass a sender; the app sends through the organisation's email adapter. */
  email?: (organisationId: string) => EmailSender;
};

/**
 * "Forgot password?": for a person who can sign in, stores the hash of a new 30-minute token and
 * emails the link. Unknown or deactivated addresses get the same answer and no email.
 */
export async function requestPasswordReset(
  input: unknown,
  deps: RequestDeps = {},
): Promise<ResetRequestResult> {
  const { email } = parseInput(forgotPasswordSchema, input);
  const now = deps.now ?? new Date();
  const limiters = deps.limiters ?? defaultLimiters;

  const byIp = limiters.ip.hit(`ip:${deps.ip ?? "unknown"}`, now.getTime());
  if (!byIp.ok) return { status: "rate_limited", retryAfterSeconds: byIp.retryAfterSeconds };
  const byEmail = limiters.email.hit(`email:${email}`, now.getTime());
  if (!byEmail.ok) return { status: "rate_limited", retryAfterSeconds: byEmail.retryAfterSeconds };

  const user = await db.user.findUnique({
    where: { email },
    select: {
      id: true,
      name: true,
      email: true,
      lastOrganisationId: true,
      memberships: {
        orderBy: { createdAt: "asc" },
        select: {
          organisationId: true,
          role: true,
          teamId: true,
          active: true,
          organisation: { select: { status: true } },
        },
      },
    },
  });
  const membership = user
    ? pickMembership(
        user.memberships.map(({ organisation, ...m }) => ({
          ...m,
          suspended: organisation.status === "SUSPENDED",
        })),
        user.lastOrganisationId,
      )
    : null;
  if (!user || !membership) return { status: "sent" };

  const token = newResetToken();
  await db.passwordResetToken.create({
    data: { userId: user.id, tokenHash: hashResetToken(token), expiresAt: resetExpiry(now) },
  });

  const sender = (deps.email ?? ((organisationId) => getAdapter("email", { organisationId })))(
    membership.organisationId,
  );
  // A failed send is logged in IntegrationLog by the adapter; the answer stays the same.
  await sender.send({
    to: user.email,
    subject: "Reset your BalloCRM password",
    text: `Hello ${user.name},\n\nSomeone asked to reset the password for this BalloCRM account. Open this link to choose a new one:\n\n${appUrl()}/reset-password/${token}\n\nThe link works once and expires in 30 minutes. If you didn't ask for it, ignore this email: your password stays the same.`,
  });

  return { status: "sent" };
}

/** What the reset page shows for a token: the form, or why it cannot be used. */
export async function checkResetToken(token: string, now = new Date()): Promise<ResetTokenState> {
  if (!token || token.length > 200) return "invalid";
  const row = await db.passwordResetToken.findUnique({
    where: { tokenHash: hashResetToken(token) },
    select: { expiresAt: true, usedAt: true },
  });
  return resetTokenState(row, now);
}

/**
 * Sets the new password from a valid token, then marks it and every other open link for that
 * person as used. Audited in the organisation the person last used.
 */
export async function resetPassword(input: unknown, now = new Date()): Promise<{ userId: string }> {
  const { token, password } = parseInput(resetPasswordSchema, input);
  const row = await db.passwordResetToken.findUnique({
    where: { tokenHash: hashResetToken(token) },
    select: {
      id: true,
      userId: true,
      expiresAt: true,
      usedAt: true,
      user: {
        select: {
          lastOrganisationId: true,
          memberships: { orderBy: { createdAt: "asc" }, select: { organisationId: true } },
        },
      },
    },
  });
  const state = resetTokenState(row, now);
  if (!row || state !== "valid") throw tokenError(state);

  const organisationId = row.user.lastOrganisationId ?? row.user.memberships[0]?.organisationId;
  if (!organisationId) throw tokenError("invalid");
  const hash = await hashPassword(password);

  return withAudit(
    {
      actor: null,
      organisationId,
      entity: "User",
      entityId: row.userId,
      action: "UPDATE",
      after: { passwordReset: "self-service link" },
    },
    () =>
      db.$transaction(async (tx) => {
        // Claim the token first: a second request with the same link finds it used and stops.
        const claimed = await tx.passwordResetToken.updateMany({
          where: { id: row.id, usedAt: null },
          data: { usedAt: now },
        });
        if (claimed.count !== 1) throw tokenError("used");
        await tx.user.update({ where: { id: row.userId }, data: { password: hash } });
        await tx.passwordResetToken.updateMany({
          where: { userId: row.userId, usedAt: null },
          data: { usedAt: now },
        });
        return { userId: row.userId };
      }),
  );
}

const TOKEN_MESSAGES: Record<Exclude<ResetTokenState, "valid">, string> = {
  invalid: "This reset link isn't valid. Request a new one.",
  used: "This reset link has already been used. Request a new one.",
  expired: "This reset link has expired. Request a new one.",
};

export class ResetTokenError extends AppError {
  constructor(readonly state: Exclude<ResetTokenState, "valid">) {
    super("CONFLICT", TOKEN_MESSAGES[state]);
  }
}

function tokenError(state: ResetTokenState): ResetTokenError {
  return new ResetTokenError(state === "valid" ? "invalid" : state);
}
