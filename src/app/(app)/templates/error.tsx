"use client";

import { SectionHeader } from "@/components/shell/section-header";

import { ErrorState } from "@/components/shared/page-states";

/** The templates could not load: say so and offer a retry. */
export default function TemplatesError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <SectionHeader />
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState
          title="We could not load the templates"
          text="This is usually a dropped connection. Nothing you saved is lost."
          onRetry={reset}
        />
      </section>
    </>
  );
}
