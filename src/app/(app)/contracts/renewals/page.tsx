import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { SectionHeader } from "@/components/shell/section-header";
import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { listRenewals } from "@/modules/contracts/queries";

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
  // Older links opened a contract over this list; it has its own page now.
  const raw = await searchParams;
  if (typeof raw.open === "string" && raw.open) {
    redirect(`/contracts/${encodeURIComponent(raw.open)}`);
  }
  const rows = await listRenewals(user);
  return (
    <>
      <SectionHeader />
      <RenewalsList rows={rows} />
    </>
  );
}
