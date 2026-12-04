"use client";

import { SectionHeader } from "@/components/shell/section-header";

import { ErrorState } from "@/components/shared/page-states";

export default function CampaignsError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <SectionHeader />
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState
          title="The campaigns didn't load"
          text="Something went wrong on our side. Try again in a moment."
          onRetry={reset}
        />
      </section>
    </>
  );
}
