"use client";

import { useWord } from "@/components/industry/industry-provider";
import { SectionHeader } from "@/components/shell/section-header";
import { ErrorState } from "@/components/shared/page-states";

/** The leads page could not load: say so and offer a retry. */
export default function LeadsError({ reset }: { error: Error; reset: () => void }) {
  const w = useWord();
  return (
    <>
      <SectionHeader />
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState
          title={`We could not load your ${w("lead", { plural: true, lower: true })}`}
          text="This is usually a dropped connection. Nothing you saved is lost."
          onRetry={reset}
        />
      </section>
    </>
  );
}
