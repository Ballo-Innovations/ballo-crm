import { SectionHeader } from "@/components/shell/section-header";
import { Suspense } from "react";
import { CampaignPrompts } from "@/components/campaigns/campaign-prompts";
import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { syncContractLifecycle } from "@/modules/contracts/mutations";
import { parseFilter, parseSort } from "@/modules/contracts/service";
import {
  getContract,
  listAccountOptions,
  listContracts,
  listTemplates,
  prefillFor,
} from "@/modules/contracts/queries";

import { ContractsList } from "./contracts-list";

export const metadata: Metadata = { title: "Contracts" };

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

/**
 * Contracts (E7-02..E7-05): the repository, `?open=<id>` for a contract's detail, and
 * `?open=new` for the new-from-template flow (`&account=` and `&opportunity=` prefill it, E7-07).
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
  const openId = one(raw.open) || null;
  const canSend = can(user, "contracts.send");
  const isNew = openId === "new" && canSend;
  const accountId = one(raw.account);
  const opportunityId = one(raw.opportunity) || null;

  const [result, contract, templates, accounts, prefill] = await Promise.all([
    listContracts(user, q, { filter, sort }),
    openId && openId !== "new" ? getContract(user, openId).catch(() => "error" as const) : null,
    canSend ? listTemplates(user) : [],
    canSend ? listAccountOptions(user) : [],
    isNew && accountId ? prefillFor(user, accountId, opportunityId) : null,
  ]);

  return (
    <>
      <SectionHeader
        actions={
          <Link
            href="/contracts/renewals"
            className="bg-soft hover:bg-line ml-auto rounded-full px-4 py-2 text-sm font-semibold"
          >
            Renewals
          </Link>
        }
      />
      <Suspense fallback={null}>
        <CampaignPrompts user={user} keys={["renewals"]} title="Renewal campaign" />
      </Suspense>
      <ContractsList
        q={q}
        filter={filter}
        sort={sort}
        result={result}
        openId={openId === "new" && !canSend ? null : openId}
        contract={contract}
        canSend={canSend}
        canCreateDeals={can(user, "records.edit")}
        templates={templates}
        accounts={accounts}
        start={
          isNew
            ? {
                accountId: prefill ? accountId : "",
                opportunity: prefill?.opportunity ?? null,
                values: prefill?.values ?? null,
                templateId: one(raw.template),
              }
            : null
        }
      />
    </>
  );
}
