import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { SectionHeader } from "@/components/shell/section-header";
import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getApprovalRule, getEmailTemplates, listTemplateRows } from "@/modules/contracts/queries";

import { ContractsTab } from "./contract-templates";

export const metadata: Metadata = { title: "Contract templates" };

/**
 * Contracts, Templates: the templates contracts are made from and the emails sent with them.
 * Moved here from Settings so they sit beside the contracts they make. Admins only, as before.
 */
export default async function ContractTemplatesPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fcontracts%2Ftemplates");
  if (!can(user, "admin.manage")) forbidden();
  const [templates, emails, approvalOver] = await Promise.all([
    listTemplateRows(user).catch(() => "error" as const),
    getEmailTemplates(user).catch(() => "error" as const),
    getApprovalRule(user).catch(() => "error" as const),
  ]);
  return (
    <>
      <SectionHeader />
      <ContractsTab templates={templates} emails={emails} approvalOver={approvalOver} />
    </>
  );
}
