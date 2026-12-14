import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getRecordTypesNav } from "@/modules/recordtypes/queries";
import { typeHref } from "@/modules/recordtypes/service";

export const metadata: Metadata = { title: "Records" };

/**
 * The menu's entry for the organisation's own record types (E22-03): it opens the first one.
 * With none defined there is nothing in the menu; someone who lands here anyway is told where
 * the types are made.
 */
export default async function RecordsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Frecords");
  if (!can(user, "records.view")) forbidden();
  const types = await getRecordTypesNav(user.organisationId);
  if (types[0]) redirect(typeHref(types[0].key));
  const admin = can(user, "admin.manage");
  return (
    <section className="bg-card rounded-card flex flex-col items-start gap-3 p-4 md:p-[26px]">
      <h1 className="text-[26px] font-bold tracking-tight">Records</h1>
      <p className="text-mute max-w-[560px] text-[15px]">
        {admin
          ? "Your organisation has no record types of its own yet. Add one for anything particular to your work, such as policies, properties, plots or shipments."
          : "Your organisation has no record types of its own yet. An admin can add them in Settings."}
      </p>
      {admin && (
        <Link
          href="/settings?tab=record-types"
          className="bg-ink text-shell inline-flex h-11 items-center rounded-full px-5 text-sm font-semibold hover:opacity-90"
        >
          Add a record type
        </Link>
      )}
    </section>
  );
}
