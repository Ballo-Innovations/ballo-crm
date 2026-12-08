import { SectionHeader } from "@/components/shell/section-header";
import type { Metadata } from "next";
import { Suspense } from "react";

import { CampaignPrompts } from "@/components/campaigns/campaign-prompts";
import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getAbmAccount, listStrategicAccounts } from "@/modules/abm/queries";
import { parseAbmParams } from "@/modules/abm/service";

import { AbmView } from "./abm-view";

export const metadata: Metadata = { title: "Key accounts - Accounts" };

/**
 * The ABM tab of Accounts (E3-03). Users see `/accounts?tab=abm` (and `/abm` redirects there);
 * next.config.ts rewrites that URL to this route. It sits in its own route group, outside
 * (app)/accounts, on purpose: accounts/loading.tsx streams that segment, and a streamed page
 * cannot answer 403.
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
  const [result, detail] = await Promise.all([
    listStrategicAccounts(user, params).catch(() => "error" as const),
    openId ? getAbmAccount(user, openId).catch(() => "error" as const) : null,
  ]);

  return (
    <>
      <SectionHeader />
      <Suspense fallback={null}>
        <CampaignPrompts
          user={user}
          keys={["abm_economic_buyers", "abm_technical_buyers", "abm_champions"]}
          title="Buying committee campaigns"
        />
      </Suspense>
      <AbmView params={params} result={result} openId={openId} detail={detail} />
    </>
  );
}
