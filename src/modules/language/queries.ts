// language module - reads (E21-20). A person's interface language is on their membership, so it
// is read for one organisation through tenantDb (ADR-005).

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { tenantDb } from "@/lib/tenant-db";

import { CATALOGUES, catalogueFor, messagesFor } from "./catalogues";
import { offeredLanguages, parseLanguage, usableLanguage } from "./service";
import type { LanguageView } from "./types";

/** Unreviewed translations are not offered in production. */
export function inProduction(): boolean {
  return process.env.APP_ENV === "prod";
}

/**
 * This person's language with its messages and the languages they may choose. A stored value
 * that is unknown, or not offered here, shows English.
 */
export async function getMyLanguage(
  user: Pick<SessionUser, "id" | "organisationId">,
  production = inProduction(),
): Promise<LanguageView> {
  const member = await tenantDb(user.organisationId).membership.findFirst({
    where: { userId: user.id },
    select: { language: true },
  });
  const languages = offeredLanguages(CATALOGUES, production);
  const code = usableLanguage(parseLanguage(member?.language), languages);
  return {
    code,
    htmlLang: catalogueFor(code)?.htmlLang ?? "en",
    messages: messagesFor(code),
    languages,
  };
}
