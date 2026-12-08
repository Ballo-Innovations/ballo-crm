// organisations module - writes. Sign-up has no signed-in user, so instead of a role check the
// action in actions.ts rate-limits it; everything else takes the session user explicitly.
// Order per AGENTS.md: role check -> zod parse -> withAudit.

import "server-only";

import { randomBytes } from "node:crypto";

import type { Plan, Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { hashPassword } from "@/lib/password";
import { PLANS, seatLimit } from "@/lib/plans";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { resolveTeam } from "@/modules/teams/mutations";
import { parseInput } from "@/lib/validation";
import { ROLE_LABEL } from "@/modules/cims/types";
import { appUrl } from "@/modules/contracts/links";
import { getAdapter } from "@/modules/integrations/registry";
import type { SafeAdapter } from "@/modules/integrations/types";
import { sourceTemplates } from "@/modules/leadgen/service";
import { redeemPromoCode } from "@/modules/platform/mutations";
import { defaultWorkspaceName, PROMO_INVALID_MESSAGE } from "@/modules/platform/service";
import type { OrganisationLocale } from "@/lib/format";

import { hasMoneyRecorded, INVITE_FIELDS, toInviteRow } from "./queries";
import {
  currencyChangeRefusal,
  hashInviteToken,
  inviteEmail,
  inviteExpiresAt,
  inviteState,
  seatsLeft,
  slugify,
  trialEndsAt,
  uniqueSlug,
} from "./service";
import {
  acceptInviteSchema,
  type AcceptedInvite,
  inviteSchema,
  type InviteRow,
  newOrganisationSchema,
  organisationLocaleSchema,
  signupSchema,
} from "./types";

export type NewOrganisation = { id: string; name: string; slug: string; plan: Plan };

const ORG_FIELDS = { id: true, name: true, slug: true, plan: true } as const;

/** A slug nobody has: the company's name, numbered when another organisation got there first. */
async function freeSlug(company: string): Promise<string> {
  const base = slugify(company);
  const taken = await db.organisation.findMany({
    where: { slug: { startsWith: base } },
    select: { slug: true },
  });
  return uniqueSlug(base, new Set(taken.map((o) => o.slug)));
}

/**
 * Self-service sign-up: a new person, their workspace as a new organisation and that person as
 * its first ADMIN. Without a promo code it starts a 14-day trial; with a usable one it gets the
 * code's plan, ACTIVE, with no trial and nothing to pay. The code is redeemed in the same
 * transaction that creates the organisation, so a refused code creates nothing and a code's last
 * use cannot go to two people. An email that already has an account is refused: that person
 * signs in and adds the organisation from there (`createOrganisation`), so nobody can attach an
 * organisation to someone else's account. Audited inside the new organisation.
 */
export async function signUp(
  raw: unknown,
  now: Date = new Date(),
): Promise<{ userId: string; organisation: NewOrganisation }> {
  const input = parseInput(signupSchema, raw);
  const existing = await db.user.findUnique({
    where: { email: input.email },
    select: { id: true },
  });
  if (existing) {
    throw new AppError("VALIDATION", "This email already has an account. Sign in instead.", {
      email: "This email already has an account. Sign in instead.",
    });
  }
  const name = input.company ?? defaultWorkspaceName(input.name);
  const password = await hashPassword(input.password);
  const slug = await freeSlug(name);
  let userId = "";
  const organisation = await withAudit<NewOrganisation>(
    {
      actor: null,
      organisationId: (o) => o.id,
      entity: "Organisation",
      entityId: (o) => o.id,
      action: "CREATE",
      after: (o: NewOrganisation) => o,
    },
    async () => {
      const { memberships, ...created } = await db.$transaction(async (tx) => {
        const promo = input.promoCode ? await redeemPromoCode(tx, input.promoCode, now) : null;
        if (input.promoCode && !promo) {
          throw new AppError("VALIDATION", PROMO_INVALID_MESSAGE, {
            promoCode: PROMO_INVALID_MESSAGE,
          });
        }
        return tx.organisation.create({
          data: {
            name,
            slug,
            ...(promo
              ? { plan: promo.plan, status: "ACTIVE", trialEndsAt: null, promoCodeId: promo.id }
              : { plan: input.plan, status: "TRIALING", trialEndsAt: trialEndsAt(now) }),
            memberships: {
              create: {
                role: "ADMIN",
                user: { create: { name: input.name, email: input.email, password } },
              },
            },
          },
          select: { ...ORG_FIELDS, memberships: { select: { userId: true } } },
        });
      });
      userId = memberships[0]!.userId;
      await db.user.update({ where: { id: userId }, data: { lastOrganisationId: created.id } });
      // Its lead sources, from each source's template (E13-04).
      await provisionLeadSources(created.id);
      return created;
    },
  );
  return { userId, organisation };
}

/**
 * A signed-in person sets up another organisation of their own (one email, several
 * organisations). They become its ADMIN; it starts its own trial. Audited in the new one.
 */
export async function createOrganisation(
  user: SessionUser,
  raw: unknown,
  now: Date = new Date(),
): Promise<NewOrganisation> {
  const input = parseInput(newOrganisationSchema, raw);
  const slug = await freeSlug(input.company);
  return withAudit<NewOrganisation>(
    {
      actor: user,
      organisationId: (o) => o.id,
      entity: "Organisation",
      entityId: (o) => o.id,
      action: "CREATE",
      after: (o: NewOrganisation) => o,
    },
    async () => {
      const created = await db.organisation.create({
        data: {
          name: input.company,
          slug,
          plan: input.plan,
          status: "TRIALING",
          trialEndsAt: trialEndsAt(now),
          memberships: { create: { role: "ADMIN", userId: user.id } },
        },
        select: ORG_FIELDS,
      });
      // Its lead sources, from each source's template (E13-04).
      await provisionLeadSources(created.id);
      return created;
    },
  );
}

// ---------- Currency and time zone (E12-16) ----------

/**
 * An admin sets the currency and time zone the organisation shows its data in. Amounts are not
 * converted: once money is recorded a change of currency needs `confirmCurrency`, and a
 * currency with other decimals is refused (`currencyChangeRefusal`). BalloCRM's own prices and
 * payments stay in kwacha. Audited; refused for a read-only organisation like every write.
 */
export async function updateOrganisationLocale(
  user: SessionUser,
  raw: unknown,
): Promise<OrganisationLocale> {
  assertCan(user, "admin.manage");
  const { currency, timeZone, confirmCurrency } = parseInput(organisationLocaleSchema, raw);
  const before = await db.organisation.findUniqueOrThrow({
    where: { id: user.organisationId },
    select: { currency: true, timeZone: true },
  });
  const refusal = currencyChangeRefusal({
    from: before.currency,
    to: currency,
    hasMoney: before.currency !== currency && (await hasMoneyRecorded(user.organisationId)),
    confirmed: confirmCurrency,
  });
  if (refusal) throw new AppError("VALIDATION", refusal, { currency: refusal });
  return withAudit<OrganisationLocale>(
    {
      actor: user,
      entity: "Organisation",
      entityId: user.organisationId,
      action: "UPDATE",
      before,
      after: { currency, timeZone },
    },
    () =>
      db.organisation.update({
        where: { id: user.organisationId },
        data: { currency, timeZone },
        select: { currency: true, timeZone: true },
      }),
  );
}

// ---------- Seats ----------

/** Whether the organisation's plan has room for one more active member (ADR-005). */
async function seatUse(organisationId: string): Promise<{ plan: Plan; free: boolean }> {
  const [org, active] = await Promise.all([
    db.organisation.findUniqueOrThrow({ where: { id: organisationId }, select: { plan: true } }),
    db.membership.count({ where: { organisationId, active: true } }),
  ]);
  return { plan: org.plan, free: seatsLeft(org.plan, active) !== 0 };
}

/**
 * Refuses with CONFLICT when every seat of the organisation's plan is taken (ADR-005). Worded
 * for the organisation's admin: used when adding, reactivating or inviting someone.
 */
export async function assertSeatFree(organisationId: string): Promise<void> {
  const { plan, free } = await seatUse(organisationId);
  if (!free) {
    throw new AppError(
      "CONFLICT",
      `Your ${PLANS[plan].name} plan has ${seatLimit(plan)} users and all are in use. Deactivate someone or move to a larger plan.`,
    );
  }
}

// ---------- Invitations (E12-13) ----------

type EmailSender = Pick<SafeAdapter<"email">, "send">;
type InviteDeps = { email?: EmailSender; now?: Date };

/** 32 random bytes: the secret in the emailed link. Only its hash is stored. */
const newInviteToken = () => randomBytes(32).toString("base64url");

const INVITE_INVALID = "This invitation isn't valid.";

/** Emails the link. The invitation is saved only once this has gone out. */
async function sendInviteEmail(
  actor: SessionUser,
  invite: { email: string; role: InviteRow["role"] },
  token: string,
  sender: EmailSender | undefined,
): Promise<void> {
  const organisation = await db.organisation.findUniqueOrThrow({
    where: { id: actor.organisationId },
    select: { name: true },
  });
  const email = sender ?? getAdapter("email", { organisationId: actor.organisationId });
  const mail = inviteEmail({
    organisationName: organisation.name,
    inviterName: actor.name,
    roleLabel: ROLE_LABEL[invite.role],
    link: `${appUrl()}/invite/${token}`,
  });
  const res = await email.send({ to: invite.email, ...mail });
  if (!res.ok) {
    throw new AppError(
      "INTERNAL",
      `The invitation email to ${invite.email} couldn't be sent. Nothing was saved; try again.`,
    );
  }
}

/**
 * Invites an email to the admin's organisation with a role and a team (ADMIN only). Refused when
 * that email is already a member or already holds an invitation here, or when the plan has no
 * free seat. The emailed link carries a single-use token that expires; only its hash is stored.
 */
export async function inviteMember(
  actor: SessionUser,
  raw: unknown,
  deps: InviteDeps = {},
): Promise<InviteRow> {
  assertCan(actor, "admin.manage");
  const input = parseInput(inviteSchema, raw);
  const now = deps.now ?? new Date();
  const organisationId = actor.organisationId;
  const tenant = tenantDb(organisationId);

  const [member, pending] = await Promise.all([
    db.membership.findFirst({
      where: { organisationId, user: { email: input.email } },
      select: { id: true },
    }),
    tenant.invite.findFirst({
      where: { email: input.email, acceptedAt: null },
      select: { id: true },
    }),
  ]);
  if (member) {
    throw new AppError("VALIDATION", "Someone already uses this email.", {
      email: "Someone here already uses this email.",
    });
  }
  if (pending) {
    const message = "This email already has an invitation. Send it again from the list.";
    throw new AppError("VALIDATION", message, { email: message });
  }
  await assertSeatFree(organisationId);

  const token = newInviteToken();
  await sendInviteEmail(actor, input, token, deps.email);
  return withAudit<InviteRow>(
    {
      actor,
      entity: "Invite",
      entityId: (i) => i.id,
      action: "CREATE",
      after: (i: InviteRow) => i,
    },
    async () =>
      toInviteRow(
        await tenant.invite.create({
          data: {
            ...input,
            teamId: await resolveTeam(tenant, input.teamId),
            organisationId,
            token: hashInviteToken(token),
            invitedById: actor.id,
            expiresAt: inviteExpiresAt(now),
          },
          select: INVITE_FIELDS,
        }),
        now,
      ),
  );
}

/** A pending invitation of the admin's own organisation, or NOT_FOUND. */
async function pendingInvite(actor: SessionUser, id: string, now: Date): Promise<InviteRow> {
  const found = await tenantDb(actor.organisationId).invite.findFirst({
    where: { id: String(id), acceptedAt: null },
    select: INVITE_FIELDS,
  });
  if (!found) throw new AppError("NOT_FOUND", "That invitation isn't available.");
  return toInviteRow(found, now);
}

/**
 * Sends a pending invitation again (ADMIN only): a new link and a new expiry, so the link in
 * the earlier email stops working. This is also how an expired invitation is renewed.
 */
export async function resendInvite(
  actor: SessionUser,
  id: string,
  deps: InviteDeps = {},
): Promise<InviteRow> {
  assertCan(actor, "admin.manage");
  const now = deps.now ?? new Date();
  const before = await pendingInvite(actor, id, now);
  await assertSeatFree(actor.organisationId);

  const token = newInviteToken();
  await sendInviteEmail(actor, before, token, deps.email);
  return withAudit<InviteRow>(
    {
      actor,
      entity: "Invite",
      entityId: before.id,
      action: "UPDATE",
      before,
      after: (i: InviteRow) => i,
    },
    async () =>
      toInviteRow(
        await tenantDb(actor.organisationId).invite.update({
          where: { id: before.id },
          data: { token: hashInviteToken(token), expiresAt: inviteExpiresAt(now) },
          select: INVITE_FIELDS,
        }),
        now,
      ),
  );
}

/** Revokes a pending invitation (ADMIN only): it is deleted, so its link is refused. Audited. */
export async function revokeInvite(actor: SessionUser, id: string): Promise<void> {
  assertCan(actor, "admin.manage");
  const before = await pendingInvite(actor, id, new Date());
  await withAudit({ actor, entity: "Invite", entityId: before.id, action: "DELETE", before }, () =>
    tenantDb(actor.organisationId).invite.delete({
      where: { id: before.id },
      select: { id: true },
    }),
  );
}

/**
 * Accepts an invitation through its link. There is no role check: the token is the secret, and
 * it names the organisation, so the lookup is on the platform client (as contract signing) and
 * everything after it runs inside that organisation.
 *
 * - An email with no account yet: the person sets a name and a password and is created.
 * - An email that already has an account: that person must be signed in; their name and
 *   password are not touched, whatever is posted.
 *
 * The seat limit is checked again here, under a lock on the organisation, and the invitation is
 * claimed in the same transaction, so a link joins one person once.
 */
export async function acceptInvite(
  token: string,
  raw: unknown,
  sessionUser: Pick<SessionUser, "id" | "email"> | null,
  now: Date = new Date(),
): Promise<AcceptedInvite> {
  const invite = token
    ? await db.invite.findUnique({
        where: { token: hashInviteToken(String(token)) },
        include: { organisation: { select: { name: true, status: true } } },
      })
    : null;
  if (!invite || invite.organisation.status === "SUSPENDED") {
    throw new AppError("NOT_FOUND", INVITE_INVALID);
  }
  const state = inviteState(invite, now);
  if (state === "used") {
    throw new AppError("CONFLICT", "This invitation has already been used.");
  }
  if (state === "expired") {
    throw new AppError("CONFLICT", "This invitation has expired. Ask for a new one.");
  }
  if (sessionUser && sessionUser.email !== invite.email) {
    throw new AppError("FORBIDDEN", `This invitation is for ${invite.email}.`);
  }

  const organisationId = invite.organisationId;
  const existing = await db.user.findUnique({
    where: { email: invite.email },
    select: {
      id: true,
      name: true,
      memberships: { where: { organisationId }, select: { id: true } },
    },
  });
  let person: { name: string; password: string } | null = null;
  if (existing) {
    if (sessionUser?.id !== existing.id) {
      throw new AppError("UNAUTHENTICATED", `Sign in as ${invite.email} to accept.`);
    }
    if (existing.memberships.length) {
      throw new AppError("CONFLICT", `You already belong to ${invite.organisation.name}.`);
    }
  } else {
    const input = parseInput(acceptInviteSchema, raw);
    person = { name: input.name, password: await hashPassword(input.password) };
  }

  const tenant = tenantDb(organisationId);
  const userId = await tenant.$transaction(
    async (tx) => {
      // One acceptance at a time per organisation, so two people cannot take the last seat.
      await tx.$queryRaw`SELECT id FROM "Organisation" WHERE id = ${organisationId} FOR UPDATE`;
      // Counted on this transaction (the tenant client scopes it to the organisation), so the
      // check sees what the lock protects and needs no second connection.
      const { plan } = await tx.organisation.findUniqueOrThrow({
        where: { id: organisationId },
        select: { plan: true },
      });
      const active = await tx.membership.count({ where: { active: true } });
      if (seatsLeft(plan, active) === 0) {
        throw new AppError(
          "CONFLICT",
          `${invite.organisation.name} has no free seat on its plan right now. Ask the person who invited you to make room, then open this link again.`,
        );
      }
      const claimed = await tx.invite.updateMany({
        where: { id: invite.id, acceptedAt: null, expiresAt: { gt: now } },
        data: { acceptedAt: now },
      });
      if (claimed.count !== 1) {
        throw new AppError("CONFLICT", "This invitation has already been used.");
      }
      const membership = await tx.membership.create({
        data: {
          organisation: { connect: { id: organisationId } },
          role: invite.role,
          ...(invite.teamId ? { team: { connect: { id: invite.teamId } } } : {}),
          user: existing
            ? { connect: { id: existing.id } }
            : {
                create: {
                  name: person!.name,
                  email: invite.email,
                  password: person!.password,
                  lastOrganisationId: organisationId,
                },
              },
        },
        select: { userId: true },
      });
      if (invite.teamId) {
        await tx.teamMember.create({
          data: { organisationId, userId: membership.userId, teamId: invite.teamId },
        });
      }
      return membership.userId;
    },
    { maxWait: 15_000, timeout: 30_000 },
  );

  // Audited as the person who joined, in the organisation they joined.
  const member: SessionUser = {
    id: userId,
    email: invite.email,
    name: existing?.name ?? person!.name,
    organisationId,
    role: invite.role,
    teamId: invite.teamId,
  };
  return withAudit<AcceptedInvite>(
    {
      actor: member,
      entity: "Invite",
      entityId: invite.id,
      action: "UPDATE",
      before: { acceptedAt: null },
      after: { acceptedAt: now, userId, role: invite.role, teamId: invite.teamId },
    },
    async () => ({ organisationId, userId, email: invite.email, created: !existing }),
  );
}

// ---------- Lead sources of a new organisation (E13-04) ----------

/**
 * A new organisation's LeadSource rows, one per source from its template (built webhook
 * channels on, the rest off). A platform write stamped with the new organisation's id, part of
 * creating it, so it is made whatever the organisation's trial dates say.
 */
async function provisionLeadSources(organisationId: string): Promise<void> {
  await db.leadSource.createMany({
    data: sourceTemplates().map((t) => ({
      organisationId,
      key: t.key,
      enabled: t.enabled,
      config: t.config as Prisma.InputJsonValue,
    })),
    skipDuplicates: true,
  });
}
