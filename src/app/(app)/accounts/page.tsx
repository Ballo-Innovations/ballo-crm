import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import {
  canEditAccount,
  getAccountOverview,
  listAccounts,
  listContacts,
  listServices,
  listTimeline,
} from "@/modules/accounts/queries";
import { parseEventTypes, parseListParams } from "@/modules/accounts/service";

import { ACCOUNT_SECTIONS, TIMELINE_PAGE, type AccountSection } from "@/modules/accounts/types";

import { getAbmAccount, listStrategicAccounts } from "@/modules/abm/queries";
import { parseAbmParams } from "@/modules/abm/service";

import { AbmView } from "./abm-view";
import { AccountsList } from "./accounts-list";
import { AccountsTabs } from "./accounts-tabs";

export const metadata: Metadata = { title: "Accounts" };

/**
 * Accounts list (E2-01): search, sector/tier/lifecycle filters, sortable columns and pages,
 * all in the URL so a view can be shared. Reps see their team's accounts only (TC-03).
 * `?open=<id>` opens the account in the docked drawer: header and Overview tab (E2-02);
 * `&section=contacts|services|timeline` shows the Contacts (E2-03), Services (E2-04) or
 * Timeline (E2-05, `&types=&events=`) tab.
 */
export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Faccounts");
  if (!can(user, "records.view")) forbidden();

  const raw = await searchParams;
  const openId = typeof raw.open === "string" && raw.open ? raw.open : null;
  const showAbm = can(user, "abm.manage");

  // ABM tab (E3-03): strategic accounts for ADMIN, MANAGER and MARKETING only; others get 403.
  if (raw.tab === "abm") {
    if (!showAbm) forbidden();
    const abmParams = parseAbmParams(raw);
    const [abmResult, detail] = await Promise.all([
      listStrategicAccounts(user, abmParams).catch(() => "error" as const),
      openId ? getAbmAccount(user, openId).catch(() => "error" as const) : null,
    ]);
    return (
      <>
        <h1 className="text-[26px] font-bold tracking-tight">Accounts</h1>
        <AccountsTabs current="abm" />
        <AbmView params={abmParams} result={abmResult} openId={openId} detail={detail} />
      </>
    );
  }

  const params = parseListParams(raw);
  const section: AccountSection =
    (openId && ACCOUNT_SECTIONS.find((t) => t.key === raw.section)?.key) || "overview";
  const eventLimit = Math.min(Math.max(Number(raw.events) || TIMELINE_PAGE, TIMELINE_PAGE), 500);
  const [result, overview, contacts, services, timeline, canEdit] = await Promise.all([
    listAccounts(user, params),
    // A failed drawer load shows its own error; it must not take the list down with it.
    openId ? getAccountOverview(user, openId).catch(() => "error" as const) : null,
    openId && section === "contacts"
      ? listContacts(user, openId)
          .then((c) => c ?? [])
          .catch(() => "error" as const)
      : null,
    openId && section === "services"
      ? listServices(user, openId).catch(() => "error" as const)
      : null,
    openId && section === "timeline"
      ? listTimeline(user, openId, {
          types: parseEventTypes(raw.types),
          limit: eventLimit,
        }).catch(() => "error" as const)
      : null,
    openId ? canEditAccount(user, openId).catch(() => false) : false,
  ]);

  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">Accounts</h1>
      {showAbm && <AccountsTabs current="all" />}
      <AccountsList
        params={params}
        result={result}
        openId={openId}
        overview={overview}
        section={section}
        contacts={contacts}
        services={services}
        timeline={timeline}
        canEdit={canEdit}
      />
    </>
  );
}
