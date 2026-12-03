"use client";

import { SectionHeader } from "@/components/shell/section-header";
import { ErrorState } from "@/components/shared/page-states";

/** The contracts list could not load: say so and offer a retry. */
export default function ContractsError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <SectionHeader />
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState
          title="Contracts didn't load"
          text="Something went wrong on our side. Try again in a moment."
          onRetry={reset}
        />
      </section>
    </>
  );
}
