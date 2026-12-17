import { CommitteeRole } from "@prisma/client";
import type { Metadata } from "next";

import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getAbmAccount, listStrategicAccounts } from "@/modules/abm/queries";
import { parseAbmParams } from "@/modules/abm/service";
import { campaignCounts } from "@/modules/campaigns/queries";
import type { CampaignKey } from "@/modules/campaigns/service";
import { featureEnabled } from "@/modules/industry/queries";

import { AbmView, type RoleCampaign } from "./abm-view";

export const metadata: Metadata = { title: "Key accounts - Accounts" };

/** The committee plays the "Message a role" menu offers, one per scoring role it reaches. */
const ROLE_CAMPAIGNS = [
  { key: "abm_economic_buyers", role: CommitteeRole.ECONOMIC_BUYER },
  { key: "abm_champions", role: CommitteeRole.CHAMPION },
  { key: "abm_technical_buyers", role: CommitteeRole.TECHNICAL_BUYER },
] as const satisfies readonly { key: CampaignKey; role: RoleCampaign["role"] }[];

/**
 * The key accounts tab of Accounts (E3-03, page review 16 Dec 2026). Users see
 * `/accounts?tab=abm` (and `/abm` redirects there); next.config.ts rewrites that URL to this
 * route. It sits in its own route group, outside (app)/accounts, on purpose: accounts/loading.tsx
 * streams that segment, and a streamed page cannot answer 403.
 * Strategic (Tier 1 and 2) accounts for ADMIN, MANAGER and MARKETING only; others get 403.
 */
export default async function AbmPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Faccounts%3Ftab%3Dabm");
  if (!can(user, "abm.manage")) forbidden();

  const raw = await searchParams;
  const params = parseAbmParams(raw);
  const openId = typeof raw.open === "string" && raw.open ? raw.open : null;
  const committeeOn = await featureEnabled(user.organisationId, "buyingCommittee").catch(
    () => true,
  );
  const [result, detail, campaigns] = await Promise.all([
    listStrategicAccounts(user, params).catch(() => "error" as const),
    openId ? getAbmAccount(user, openId).catch(() => "error" as const) : null,
    committeeOn && can(user, "engagement.log") ? roleCampaigns(user) : [],
  ]);

  return (
    <AbmView
      params={params}
      result={result}
      openId={openId}
      detail={detail}
      canEdit={can(user, "records.edit")}
      campaigns={campaigns}
    />
  );
}

/** How many people each committee play reaches; an empty list when the counts fail to load. */
async function roleCampaigns(
  user: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>,
): Promise<RoleCampaign[]> {
  const counts = await campaignCounts(
    user,
    ROLE_CAMPAIGNS.map((c) => c.key),
  ).catch(() => []);
  return ROLE_CAMPAIGNS.flatMap((c) => {
    const found = counts.find((s) => s.key === c.key);
    return found ? [{ key: c.key, role: c.role, title: found.title, count: found.count }] : [];
  });
}
