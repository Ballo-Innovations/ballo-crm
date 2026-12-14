import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, redirect } from "next/navigation";

import { EmptyState } from "@/components/shared/page-states";
import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { syncContractLifecycle } from "@/modules/contracts/mutations";
import { getContract } from "@/modules/contracts/queries";
import { WORDING_ROLES } from "@/modules/contracts/types";

import { ContractPage } from "./contract-page";

export const metadata: Metadata = { title: "Contract" };

/**
 * One contract on its own page: the banner with its status and next action, the contract as a
 * sheet, and its signers, term and activity beside it. A draft is edited on the sheet itself.
 */
export default async function ContractRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getSessionUser();
  if (!user) redirect(`/login?callbackUrl=${encodeURIComponent(`/contracts/${id}`)}`);
  if (!can(user, "records.view")) forbidden();
  // Statuses follow the dates the moment the page is opened, not only overnight.
  await syncContractLifecycle(user.organisationId).catch(() => null);
  const contract = await getContract(user, id);
  if (!contract) {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <EmptyState
          title="Contract not available"
          text="It may have been removed, or it belongs to another team."
          actions={
            <Link
              href="/contracts"
              className="bg-ink text-shell inline-flex h-11 items-center rounded-full px-5 text-sm font-semibold"
            >
              Back to contracts
            </Link>
          }
        />
      </section>
    );
  }
  const canSend = can(user, "contracts.send");
  return (
    <ContractPage
      key={contract.id}
      contract={contract}
      canSend={canSend}
      canCreateDeals={can(user, "records.edit")}
      canReword={canSend && WORDING_ROLES.includes(user.role)}
    />
  );
}
