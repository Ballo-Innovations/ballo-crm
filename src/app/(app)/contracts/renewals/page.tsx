import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { syncContractLifecycle } from "@/modules/contracts/mutations";
import { listRenewalWork } from "@/modules/contracts/queries";
import { RENEWAL_BUCKETS } from "@/modules/contracts/types";

import { RenewalsView } from "./renewals-view";

export const metadata: Metadata = { title: "Renewals" };

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

/**
 * Renewals (E7-06, page review 16 Dec 2026): what ends within 90 days and what lapsed without a
 * signed renewal, as a list by when it ends or a board by where the renewal has got
 * (`?layout=board`). `?open=<id>` opens that contract's renewal over the page; `?mark=30`
 * (the insight links) starts on that tile.
 */
export default async function RenewalsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fcontracts%2Frenewals");
  if (!can(user, "records.view")) forbidden();
  const raw = await searchParams;
  // Statuses follow the dates the moment the page is opened, so lapsed ones show today.
  await syncContractLifecycle(user.organisationId).catch(() => null);
  const items = await listRenewalWork(user).catch(() => null);
  // A link to a contract that is not on this page opens the contract's own page.
  const open = one(raw.open);
  if (open && items && !items.some((r) => r.id === open)) {
    redirect(`/contracts/${encodeURIComponent(open)}`);
  }
  const mark = one(raw.mark);
  return (
    <RenewalsView
      items={items}
      initialBucket={RENEWAL_BUCKETS.find((b) => b === mark) ?? null}
      meId={user.id}
      canAct={can(user, "contracts.send")}
      canDeal={can(user, "records.edit")}
      canCampaign={can(user, "engagement.log")}
      canTemplates={can(user, "admin.manage")}
    />
  );
}
