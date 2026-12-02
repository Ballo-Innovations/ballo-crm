"use client";

import { useRouter } from "next/navigation";

import { EngagementChart } from "@/components/charts/engagement-chart";
import { ErrorState } from "@/components/shared/page-states";
import type { EngagementMonth } from "@/modules/engagement/types";

/** The events-per-month chart (E3-06), or its error state with a retry. */
export function EngagementChartCard({
  months,
  filtered,
}: {
  months: EngagementMonth[] | "error";
  filtered: boolean;
}) {
  const router = useRouter();
  if (months === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState
          title="The engagement chart didn't load"
          text="Something went wrong on our side. The event log below still works."
          onRetry={() => router.refresh()}
        />
      </section>
    );
  }
  return <EngagementChart months={months} filtered={filtered} />;
}
