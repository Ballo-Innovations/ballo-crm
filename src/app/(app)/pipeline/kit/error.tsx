"use client";

import { ErrorState } from "@/components/shared/page-states";

/** The Kit library could not load: say so and offer a retry. */
export default function KitLibraryError({ reset }: { error: Error; reset: () => void }) {
  return (
    <section className="bg-card rounded-card p-4 md:p-[26px]">
      <ErrorState
        title="We could not load the kit library"
        text="This is usually a dropped connection. Nothing you saved is lost."
        onRetry={reset}
      />
    </section>
  );
}
