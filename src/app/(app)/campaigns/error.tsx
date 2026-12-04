"use client";

import { ErrorState } from "@/components/shared/page-states";

export default function CampaignsError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">Campaigns</h1>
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
