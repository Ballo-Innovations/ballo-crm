"use client";

import Link from "next/link";

import { ErrorState } from "@/components/shared/page-states";

/** The account page could not load: say so, offer a retry and the way back. */
export default function AccountError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <Link href="/accounts" className="text-mute text-sm underline underline-offset-4">
        Back to accounts
      </Link>
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState
          title="This account didn't load"
          text="Something went wrong on our side. Try again in a moment."
          onRetry={reset}
        />
      </section>
    </div>
  );
}
