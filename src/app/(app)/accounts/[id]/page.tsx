import { Role } from "@prisma/client";
import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import {
  canEditAccount,
  getAccountEditFields,
  getAccountOverview,
  listAccountOwnerOptions,
  listContacts,
  listServices,
  listTimeline,
} from "@/modules/accounts/queries";
import { parseEventTypes } from "@/modules/accounts/service";
import { ACCOUNT_SECTIONS, TIMELINE_PAGE, type AccountSection } from "@/modules/accounts/types";
import { openCaseCounts } from "@/modules/cases/queries";
import { getMarketingConsent } from "@/modules/cims/queries";
import { listAccountDeals, listRecommendations } from "@/modules/intelligence/queries";
import { countEnabledRules } from "@/modules/intelligence/rules/queries";

import { AccountPage } from "../account-page";

/** Recent activity on the Overview: the latest few events. */
const RECENT_EVENTS = 5;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const user = await getSessionUser();
  if (!user) return { title: "Account" };
  const { id } = await params;
  const account = await getAccountOverview(user, id).catch(() => null);
  return { title: account?.name ?? "Account" };
}

/**
 * One account on its own page (P1 design): header with the main actions, headline figures,
 * and the Overview, Contacts, Services, Timeline and Cases tabs (`?section=`). Replaces the
 * drawer the list used to open; `/accounts?open=<id>` redirects here.
 */
export default async function AccountRoute({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const user = await getSessionUser();
  if (!user) redirect(`/login?callbackUrl=${encodeURIComponent(`/accounts/${id}`)}`);
  if (!can(user, "records.view")) forbidden();

  const raw = await searchParams;
  const section: AccountSection =
    ACCOUNT_SECTIONS.find((t) => t.key === raw.section)?.key ?? "overview";
  const eventLimit = Math.min(Math.max(Number(raw.events) || TIMELINE_PAGE, TIMELINE_PAGE), 500);
  const overviewTab = section === "overview";

  const [overview, contacts, services, timeline, canEdit] = await Promise.all([
    getAccountOverview(user, id).catch(() => "error" as const),
    // Overview shows contacts and services in its side column, so both load there too.
    overviewTab || section === "contacts"
      ? listContacts(user, id)
          .then((c) => c ?? [])
          .catch(() => "error" as const)
      : null,
    overviewTab || section === "services"
      ? listServices(user, id).catch(() => "error" as const)
      : null,
    overviewTab || section === "timeline"
      ? listTimeline(user, id, {
          types: section === "timeline" ? parseEventTypes(raw.types) : [],
          limit: section === "timeline" ? eventLimit : RECENT_EVENTS,
        }).catch(() => "error" as const)
      : null,
    canEditAccount(user, id).catch(() => false),
  ]);

  const found = overview && overview !== "error";
  const [consent, deals, recommendations, rulesOn, openCases, editFields, owners] = found
    ? await Promise.all([
        overviewTab ? getMarketingConsent(user, id).catch(() => null) : null,
        overviewTab ? listAccountDeals(user, id).catch(() => []) : [],
        overviewTab ? listRecommendations(user, id).catch(() => null) : null,
        overviewTab ? countEnabledRules(user).catch(() => 1) : 1,
        openCaseCounts(tenantDb(user.organisationId), id).catch(() => []),
        canEdit ? getAccountEditFields(user, id).catch(() => null) : null,
        canEdit ? listAccountOwnerOptions(user).catch(() => []) : [],
      ])
    : [null, [], null, 1, [], null, []];

  return (
    <AccountPage
      overview={overview}
      section={section}
      contacts={contacts}
      services={services}
      timeline={timeline}
      canEdit={canEdit}
      consent={consent}
      deals={deals}
      recommendations={recommendations}
      rulesOn={rulesOn > 0}
      canCreateDeal={can(user, "records.edit")}
      canRegenerate={user.role === Role.ADMIN || user.role === Role.MANAGER}
      canContact={can(user, "engagement.log")}
      canSyncEspf={user.role === Role.ADMIN || user.role === Role.MANAGER}
      editFields={editFields}
      owners={owners}
      openCases={openCases}
    />
  );
}
