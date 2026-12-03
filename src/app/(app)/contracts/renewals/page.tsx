import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getContract, listRenewals } from "@/modules/contracts/queries";

import { RenewalsList } from "./renewals-list";

export const metadata: Metadata = { title: "Renewals" };

/** Renewals (E7-06): signed and active contracts ending within 90 days, soonest first. */
export default async function RenewalsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fcontracts%2Frenewals");
  if (!can(user, "records.view")) forbidden();
  const raw = await searchParams;
  const openId = typeof raw.open === "string" && raw.open ? raw.open : null;
  const [rows, contract] = await Promise.all([
    listRenewals(user),
    openId ? getContract(user, openId).catch(() => "error" as const) : null,
  ]);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-[26px] font-bold tracking-tight">Renewals</h1>
        <Link
          href="/contracts"
          className="bg-soft hover:bg-line ml-auto rounded-full px-4 py-2 text-sm font-semibold"
        >
          All contracts
        </Link>
      </div>
      <RenewalsList
        rows={rows}
        openId={openId}
        contract={contract}
        canSend={can(user, "contracts.send")}
        canCreateDeals={can(user, "records.edit")}
      />
    </>
  );
}
