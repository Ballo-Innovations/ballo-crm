"use client";

import { useRouter } from "next/navigation";

import { ErrorState } from "@/components/shared/page-states";

export function DashboardLoadError() {
  const router = useRouter();
  return (
    <section className="bg-card rounded-card p-4 md:p-[26px]">
      <ErrorState title="Couldn't load the dashboard" onRetry={() => router.refresh()} />
    </section>
  );
}
