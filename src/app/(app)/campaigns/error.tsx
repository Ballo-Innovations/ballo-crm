"use client";

import { SectionHeader } from "@/components/shell/section-header";

import { ErrorState } from "@/components/shared/page-states";

export default function CampaignsError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <SectionHeader />
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState
          title="We could not load your campaigns"
          text="This is usually a dropped connection. Nothing was sent or stopped because of it."
          onRetry={reset}
        />
      </section>
    </>
  );
}
