import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { listReports, reportLabels, runReport } from "@/modules/reports/queries";
import { STARTER_REPORTS } from "@/modules/reports/service";
import type { ReportResult } from "@/modules/reports/types";

import { ReportsWorkspace } from "./reports-workspace";

export const metadata = { title: "Reports" };

/**
 * /reports (E17-07): saved reports (mine and shared) on the left, the builder and its result on
 * the right. `?r=<id>` opens a saved report; without it the builder starts from the first starter.
 */
export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Freports");
  if (!can(user, "records.view")) forbidden();

  const raw = (await searchParams).r;
  // Stage names and the organisation's words for stored keys; without them keys show as stored.
  const [reports, labels] = await Promise.all([
    listReports(user),
    reportLabels(user).catch(() => undefined),
  ]);
  const open = reports.find((r) => r.id === raw) ?? null;
  const definition = open?.definition ?? STARTER_REPORTS[0]!.definition;
  let result: ReportResult | "error";
  try {
    result = await runReport(user, definition);
  } catch {
    result = "error";
  }

  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">Reports</h1>
      <ReportsWorkspace
        key={open?.id ?? "new"}
        reports={reports}
        open={open}
        initialDefinition={definition}
        initialResult={result}
        canShare={user.role === "ADMIN" || user.role === "MANAGER"}
        labels={labels}
      />
    </>
  );
}
