import { SectionHeader } from "@/components/shell/section-header";
import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { decodeFill } from "@/modules/assist/service";
import {
  getLead,
  listAccountOptions,
  listLeadOwnerOptions,
  listLeads,
} from "@/modules/pipeline/queries";
import { canEditLead, parseLeadListParams } from "@/modules/pipeline/service";
import { sectorKeys } from "@/modules/sectors/queries";

import { LeadsList } from "./leads-list";

export const metadata: Metadata = { title: "Leads" };

/**
 * Leads (E1-01): search, status and sector filters, pages, all in the URL. `?open=new` opens
 * the drawer to add a lead; `?open=<id>` edits one. Reps see their team's leads and the
 * unassigned pool; they change their own and the pool.
 */
export default async function LeadsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fleads");
  if (!can(user, "records.view")) forbidden();

  const raw = await searchParams;
  const params = parseLeadListParams(raw, await sectorKeys(user));
  const openId = typeof raw.open === "string" && raw.open ? raw.open : null;
  const [result, lead] = await Promise.all([
    listLeads(user, params),
    openId && openId !== "new" ? getLead(user, openId).catch(() => "error" as const) : null,
  ]);
  const canCreate = can(user, "records.edit");
  const canEdit =
    openId === "new" ? canCreate : !!lead && lead !== "error" && canEditLead(user, lead);
  const [accounts, owners] = await Promise.all([
    canEdit && openId !== "new" ? listAccountOptions(user) : [],
    canEdit ? listLeadOwnerOptions(user) : [],
  ]);

  // E5-13: "Edit in form" on Brutus's confirm card opens the new-lead form with its values.
  const fill =
    openId === "new" && canCreate
      ? decodeFill("lead", typeof raw.fill === "string" ? raw.fill : undefined)
      : null;

  return (
    <>
      <SectionHeader />
      <LeadsList
        params={params}
        result={result}
        openId={openId}
        lead={lead}
        canCreate={canCreate}
        canEdit={canEdit}
        accounts={accounts}
        owners={owners}
        fill={fill}
      />
    </>
  );
}
