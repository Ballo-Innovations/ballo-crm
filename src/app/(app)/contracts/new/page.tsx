import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { listAccountOptions, listTemplates, prefillFor } from "@/modules/contracts/queries";

import { NewContract } from "./new-contract";

export const metadata: Metadata = { title: "New contract" };

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

/**
 * New contract (E7-02, E7-07; design N8): pick the account and the template, then fill the
 * contract itself. `?account=` and `?opportunity=` start it from an account or a won deal,
 * `?template=` picks the template.
 */
export default async function NewContractPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fcontracts%2Fnew");
  if (!can(user, "contracts.send")) forbidden();
  const raw = await searchParams;
  const accountId = one(raw.account);
  const opportunityId = one(raw.opportunity) || null;
  const [templates, accounts, prefill] = await Promise.all([
    listTemplates(user),
    listAccountOptions(user),
    accountId ? prefillFor(user, accountId, opportunityId) : null,
  ]);
  return (
    <NewContract
      templates={templates}
      accounts={accounts}
      canManageTemplates={can(user, "admin.manage")}
      start={{
        accountId: prefill ? accountId : "",
        opportunity: prefill?.opportunity ?? null,
        values: prefill?.values ?? null,
        templateId: one(raw.template),
      }}
    />
  );
}
