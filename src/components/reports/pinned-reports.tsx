import Link from "next/link";

import { ResultView } from "@/components/reports/report-result";
import type { SessionUser } from "@/lib/auth";
import { pinnedReports, reportLabels } from "@/modules/reports/queries";

/**
 * The reports the user pinned (E17-07), up to four, each run fresh, under the dashboard.
 * Nothing shows when none are pinned; a failed load says so without breaking the dashboard.
 */
export async function PinnedReports({ user }: { user: SessionUser }) {
  const [pinned, labels] = await Promise.all([
    pinnedReports(user).catch(() => "error" as const),
    reportLabels(user).catch(() => undefined),
  ]);
  if (pinned !== "error" && pinned.length === 0) return null;
  return (
    <section aria-labelledby="pinned-reports-h" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 id="pinned-reports-h" className="text-lg font-semibold">
          Pinned reports
        </h2>
        <Link href="/reports" className="text-sm font-semibold underline-offset-4 hover:underline">
          All reports
        </Link>
      </div>
      {pinned === "error" ? (
        <p className="bg-card rounded-card text-mute p-4 text-sm">
          Your pinned reports didn&apos;t load. Reload to try again.
        </p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {pinned.map(({ report, result }) => (
            <article
              key={report.id}
              className="bg-card rounded-card flex min-w-0 flex-col gap-3 p-4 md:p-[26px]"
            >
              <Link href={`/reports?r=${report.id}`} className="font-semibold hover:underline">
                {report.name}
              </Link>
              <ResultView
                def={report.definition}
                result={result}
                labels={labels?.[report.definition.source]}
                compact
              />
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
