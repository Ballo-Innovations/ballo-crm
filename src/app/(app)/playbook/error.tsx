"use client";

import { ErrorState } from "@/components/shared/page-states";

/** The playbook could not load: say so and offer a retry. */
export default function PlaybookError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">Playbook</h1>
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState
          title="The playbook didn't load"
          text="Something went wrong on our side. Try again in a moment."
          onRetry={reset}
        />
      </section>
    </>
  );
}
