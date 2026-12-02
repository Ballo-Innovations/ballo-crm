import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { withFocusOneLiners } from "@/modules/intelligence/mutations";
import { listFocus } from "@/modules/intelligence/queries";
import { URGENCY } from "@/modules/intelligence/service";

import { FocusList, FocusLoadError } from "./focus-list";

export const metadata: Metadata = { title: "Focus List" };

/**
 * Focus List (E4-06): the open deals to work today, ranked by weighted value x urgency. A rep
 * sees their own top 5, a manager the top 10 across the team. Each row opens the deal's drawer
 * on Pipeline.
 */
export default async function FocusPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fpipeline%2Ffocus");
  if (!can(user, "records.view")) forbidden();

  // E5-04: each row's one-liner comes from the AI cache, a new Brutus reply or the template.
  const list = await listFocus(user)
    .then((ranked) => withFocusOneLiners(tenantDb(user.organisationId), ranked))
    .catch(() => "error" as const);
  const mine = user.role === "REP";

  return (
    <>
      <div className="flex flex-col gap-2">
        <Link
          href="/pipeline"
          className="text-mute hover:text-ink inline-flex w-fit items-center gap-1.5 text-sm font-medium"
        >
          <ArrowLeft aria-hidden className="size-4" />
          Pipeline
        </Link>
        <h1 className="text-[26px] font-bold tracking-tight">Focus List</h1>
        <p className="text-mute max-w-[62ch] text-sm">
          {mine ? "Your" : "The team's"} top {list === "error" ? "" : `${list.limit} `}
          open deals to work today, ranked by weighted value and urgency: a deal closing within{" "}
          {URGENCY.closingSoon.underDays} days counts {URGENCY.closingSoon.factor} times, one quiet
          for more than {URGENCY.needsRescue.overDays} days {URGENCY.needsRescue.factor} times.
        </p>
      </div>
      {list === "error" ? <FocusLoadError /> : <FocusList list={list} showOwner={!mine} />}
    </>
  );
}
