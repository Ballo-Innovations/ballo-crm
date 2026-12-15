import { SectionHeader } from "@/components/shell/section-header";
import { Suspense } from "react";
import { CampaignPrompts } from "@/components/campaigns/campaign-prompts";
import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { syncContractLifecycle } from "@/modules/contracts/mutations";
import { parseFilter, parseSort } from "@/modules/contracts/service";
import { listContracts } from "@/modules/contracts/queries";

import { ContractsList } from "./contracts-list";

export const metadata: Metadata = { title: "Contracts" };

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

/**
 * Contracts (E7-02..E7-05): the repository. A contract opens on its own page, and a new one
 * starts at /contracts/new. Older links (`?open=<id>`, `?open=new&account=&opportunity=`) are
 * sent on to those pages.
 */
export default async function ContractsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fcontracts");
  if (!can(user, "records.view")) forbidden();

  const raw = await searchParams;
  const q = one(raw.q);
  const filter = parseFilter(one(raw.status));
  const sort = parseSort(one(raw.sort));
  // Statuses follow the dates the moment the page is opened, not only overnight.
  await syncContractLifecycle(user.organisationId).catch(() => null);
  const openId = one(raw.open);
  if (openId === "new") {
    const p = new URLSearchParams();
    for (const k of ["account", "opportunity", "template"]) if (one(raw[k])) p.set(k, one(raw[k]));
    redirect(`/contracts/new${p.size ? `?${p}` : ""}`);
  }
  if (openId) redirect(`/contracts/${encodeURIComponent(openId)}`);

  const result = await listContracts(user, q, { filter, sort });

  return (
    <>
      <SectionHeader />
      <Suspense fallback={null}>
        <CampaignPrompts user={user} keys={["renewals"]} title="Renewal campaign" />
      </Suspense>
      <ContractsList
        q={q}
        filter={filter}
        sort={sort}
        result={result}
        canSend={can(user, "contracts.send")}
      />
    </>
  );
}
