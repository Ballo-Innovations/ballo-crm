// leadalerts module - reads (E13-48).

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant-db";

import { DIGEST_ROLES } from "./service";
import type { AlertPreferences } from "./types";

/** The signed-in person's own alert choices in this organisation. */
export async function getAlertPreferences(user: SessionUser): Promise<AlertPreferences> {
  const member = await tenantDb(user.organisationId).membership.findFirst({
    where: { userId: user.id },
    select: { leadAlertEmail: true, leadDigest: true, user: { select: { email: true } } },
  });
  return {
    leadAlertEmail: member?.leadAlertEmail ?? true,
    leadDigest: member?.leadDigest ?? true,
    digestOffered: DIGEST_ROLES.includes(user.role),
    email: member?.user.email ?? null,
  };
}
