import { PageSettings } from "@/app/(app)/settings/page-settings";
import { SectionHeader } from "@/components/shell/section-header";
import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { EngagementConversionCard } from "@/components/charts/engagement-conversion";
import { MailboxSync } from "@/components/mailsync/mailbox-sync";
import {
  engagementByMonth,
  engagementConversionFor,
  listAccountChoices,
  listEngagementEvents,
} from "@/modules/engagement/queries";
import { parseEngagementListParams } from "@/modules/engagement/service";

import { EngagementChartCard } from "./engagement-chart-card";
import { EngagementLog } from "./engagement-log";

export const metadata: Metadata = { title: "Engagement" };

/**
 * Engagement (E3-01): the event log of DC tours, demos, events, meetings and inbound email on
 * the accounts the user may see, with search and type filters in the URL. `?open=new` opens the
 * drawer to log an event (roles with "engagement.log"); `?open=<id>` shows one event.
 */
export default async function EngagementPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fengagement");
  if (!can(user, "records.view")) forbidden();

  const raw = await searchParams;
  const params = parseEngagementListParams(raw);
  const openId = typeof raw.open === "string" && raw.open ? raw.open : null;
  const canLog = can(user, "engagement.log");
  const [result, months, accounts, conversion] = await Promise.all([
    listEngagementEvents(user, params),
    // E3-06: a chart that fails to load must not take the event log down with it.
    engagementByMonth(user, params).catch(() => "error" as const),
    canLog && openId === "new" ? listAccountChoices(user) : [],
    // Engagement and won deals: like the chart, a failure here leaves the log working.
    engagementConversionFor(user).catch(() => "error" as const),
  ]);

  return (
    <>
      <SectionHeader
        actions={
          <>
            {canLog && <MailboxSync />}
            <PageSettings user={user} page="/engagement" raw={raw} />
          </>
        }
      />
      <EngagementChartCard months={months} filtered={!!params.q || params.types.length > 0} />
      <EngagementConversionCard data={conversion} />
      <EngagementLog
        params={params}
        result={result}
        openId={openId}
        canLog={canLog}
        accounts={accounts}
      />
    </>
  );
}
