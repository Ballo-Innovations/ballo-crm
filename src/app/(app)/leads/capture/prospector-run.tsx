"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Sparkles } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { runProspectorNowAction } from "@/modules/leadgen/actions";

const STEPS = [
  "Reading your lead profile",
  "Searching the web, news and tenders",
  "Reading what it found",
  "Skipping companies already in the CRM",
  "Finding the people to contact",
];

/**
 * "Search now": runs the AI prospector and says what it found. While it runs, the steps Brutus
 * is on turn over so the wait reads as work. What it finds waits in Suggested.
 */
export function ProspectorRun({
  blocked,
  variant = "hero",
  onSuggested = false,
}: {
  /** Why it cannot run, in words; null when it can. */
  blocked: string | null;
  variant?: "hero" | "primary";
  /** On the Suggested tab: refresh the list instead of linking to it. */
  onSuggested?: boolean;
}) {
  const router = useRouter();
  const [running, start] = useTransition();
  const [step, setStep] = useState(0);

  const run = () =>
    start(async () => {
      setStep(0);
      const timer = window.setInterval(
        () => setStep((s) => Math.min(s + 1, STEPS.length - 1)),
        1800,
      );
      const res = await runProspectorNowAction();
      window.clearInterval(timer);
      if (!res.ok) return void notify.error(res.error.message);
      const r = res.data;
      if (r.error) return void notify.error(r.error);
      router.refresh();
      if (!r.found)
        return void notify.info(
          r.skipped
            ? "Brutus found only companies you already have. Try again later or widen your lead profile."
            : "Brutus found nothing new this time. Widen your lead profile for more.",
        );
      const msg = `Brutus found ${r.found} new ${r.found === 1 ? "lead" : "leads"}`;
      if (onSuggested) notify.success(msg);
      else
        notify.success(msg, {
          action: { label: "Review", onClick: () => router.push("/leads?view=suggested") },
        });
    });

  return (
    <div className="flex flex-col items-start gap-1.5">
      <AppButton
        variant={variant}
        icon={Sparkles}
        loading={running}
        disabled={running || !!blocked}
        onClick={run}
        title={blocked ?? undefined}
      >
        {running ? "Searching" : "Search now"}
      </AppButton>
      {running && (
        <span className="text-mute text-sm" aria-live="polite">
          {STEPS[step]}...
        </span>
      )}
    </div>
  );
}
