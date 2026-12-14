// language module - writes (E21-20): a person chooses the language they read the interface in.
// It is their own setting in one organisation, so any signed-in member may change it.

import "server-only";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";

import { CATALOGUES } from "./catalogues";
import { inProduction } from "./queries";
import { offeredLanguages } from "./service";
import { languageSchema } from "./types";

export async function setMyLanguage(user: SessionUser, raw: unknown, production = inProduction()) {
  const { language } = parseInput(languageSchema, raw);
  if (!offeredLanguages(CATALOGUES, production).some((o) => o.code === language)) {
    const message = "That language isn't available yet.";
    throw new AppError("VALIDATION", message, { language: message });
  }
  const db = tenantDb(user.organisationId);
  const member = await db.membership.findFirst({
    where: { userId: user.id },
    select: { id: true, language: true },
  });
  if (!member) throw new AppError("NOT_FOUND", "Your membership isn't available.");
  if (member.language === language) return { language };
  await withAudit(
    {
      actor: user,
      entity: "Membership",
      entityId: member.id,
      action: "UPDATE",
      before: { language: member.language },
      after: { language },
    },
    () =>
      db.membership.update({ where: { id: member.id }, data: { language }, select: { id: true } }),
  );
  return { language };
}
