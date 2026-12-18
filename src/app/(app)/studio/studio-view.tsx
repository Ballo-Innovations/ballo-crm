"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CalendarRange, HardDriveDownload, Palette, type LucideIcon } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ErrorState } from "@/components/shared/page-states";
import { cn } from "@/lib/utils";
import { bringOverAction } from "@/modules/studio/actions";
import { BROUGHT_OVER_KEY, KEPT_PREFIX, keptWords, readKept } from "@/modules/studio/kept";
import type { BringOver, StudioData, StudioViewer } from "@/modules/studio/types";

import { BrandStudio } from "./brand-studio";
import { PlanStudio } from "./plan-studio";

const SECTIONS = ["plan", "brand"] as const;
type Section = (typeof SECTIONS)[number];

const LABEL: Record<Section, [string, LucideIcon]> = {
  plan: ["Content plan", CalendarRange],
  brand: ["Brand kit", Palette],
};

/** The studio's sections, kept in the URL so a link or a reload lands in the same place. */
export function StudioView({ data, viewer }: { data: StudioData | "error"; viewer: StudioViewer }) {
  const params = useSearchParams();
  const router = useRouter();
  const raw = params.get("section");
  const section: Section = SECTIONS.includes(raw as Section) ? (raw as Section) : "plan";
  const go = (s: Section) => router.replace(`/studio?section=${s}`, { scroll: false });

  if (data === "error")
    return (
      <ErrorState
        title="We could not load the studio"
        text="This is usually a dropped connection. Nothing you saved is lost."
        onRetry={() => router.refresh()}
      />
    );

  return (
    <div className="flex flex-col gap-4">
      <nav
        aria-label="Content studio"
        className="bg-soft flex max-w-full shrink-0 gap-1 self-start overflow-x-auto rounded-full p-1"
      >
        {SECTIONS.map((s) => {
          const [label, Icon] = LABEL[s];
          return (
            <button
              key={s}
              type="button"
              onClick={() => go(s)}
              aria-current={section === s ? "page" : undefined}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold whitespace-nowrap",
                section === s ? "bg-card shadow-sm" : "hover:bg-card/60",
              )}
            >
              <Icon className="size-4" aria-hidden /> {label}
            </button>
          );
        })}
      </nav>
      <BringOverOffer />
      {section === "plan" ? (
        <PlanStudio plans={data.plans} viewer={viewer} />
      ) : (
        <BrandStudio kit={data.kit} kitSaved={data.kitSaved} viewer={viewer} />
      )}
    </div>
  );
}

function readStore(): BringOver | null {
  try {
    if (window.localStorage.getItem(BROUGHT_OVER_KEY)) return null;
    return readKept((key) => window.localStorage.getItem(`${KEPT_PREFIX}${key}`));
  } catch {
    // A blocked store has nothing to offer.
    return null;
  }
}

/**
 * The old studio kept its work in one browser. Once, this offers to save what this browser
 * still holds for the whole team; "Not now" asks again on the next visit.
 */
function BringOverOffer() {
  const router = useRouter();
  const [kept, setKept] = useState<BringOver | null>(null);
  const [busy, start] = useTransition();
  useEffect(() => {
    // localStorage exists only in the browser, so this runs after the first render.
    setKept(readStore());
  }, []);
  if (!kept) return null;

  function bring() {
    if (!kept) return;
    start(async () => {
      const res = await bringOverAction(kept);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      try {
        window.localStorage.setItem(BROUGHT_OVER_KEY, new Date().toISOString());
      } catch {
        // Not kept: the offer comes back, and bringing it over again adds copies.
      }
      setKept(null);
      const { kit, plans, templates, skipped } = res.data;
      const done = keptWords({
        kit: kit ? kept.kit : null,
        plans: kept.plans.slice(0, plans),
        templates: kept.templates.slice(0, templates),
      });
      notify.success(
        `${done ? `Brought over ${done}.` : "Nothing new to bring over."}${
          skipped
            ? ` ${skipped} could not come over: only admins, managers and marketing add to the brand kit and templates, and a template must pass its checks.`
            : ""
        }`,
      );
      router.refresh();
    });
  }

  return (
    <section
      aria-labelledby="bring-over"
      className="bg-card rounded-card flex flex-wrap items-center gap-3 p-4 md:px-[26px]"
    >
      <HardDriveDownload className="size-5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <h2 id="bring-over" className="text-sm font-semibold">
          Bring over what this browser kept
        </h2>
        <p className="text-mute text-sm">
          The studio used to save in one browser. This one still holds {keptWords(kept)}. Bring it
          over to keep it for the whole team.
        </p>
      </div>
      <div className="flex gap-2">
        <AppButton variant="ghost" size="sm" disabled={busy} onClick={() => setKept(null)}>
          Not now
        </AppButton>
        <AppButton variant="primary" size="sm" disabled={busy} onClick={bring}>
          {busy ? "Bringing it over..." : "Bring it over"}
        </AppButton>
      </div>
    </section>
  );
}
