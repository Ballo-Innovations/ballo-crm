import "server-only";

import { db } from "./db";

/**
 * Finding an organisation when there is no session to take it from (ADR-005): a webhook, a
 * public form or a link names it by its slug. These are platform lookups, so they use `db`;
 * everything after them uses `tenantDb` with the id they return.
 */

/** The id of the organisation with this slug, or null when there is none or it is suspended. */
export async function organisationIdForSlug(
  slug: string | null | undefined,
): Promise<string | null> {
  if (!slug) return null;
  const found = await db.organisation.findUnique({
    where: { slug: slug.trim().toLowerCase() },
    select: { id: true, status: true },
  });
  return found && found.status !== "SUSPENDED" ? found.id : null;
}

/** Every organisation that is not suspended: what the platform's own jobs walk. */
export async function activeOrganisationIds(): Promise<string[]> {
  const rows = await db.organisation.findMany({
    where: { status: { not: "SUSPENDED" } },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => r.id);
}
