"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Clock, LifeBuoy, Sparkles } from "lucide-react";

import { EmptyState, ErrorState } from "@/components/shared/page-states";
import { GradeBadge } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import type { FocusList as FocusListData, Urgency } from "@/modules/intelligence/types";
import { useStageConfig } from "@/components/pipeline/stage-settings";
import { stageLabels } from "@/modules/pipeline/service";

const pillLink =
  "inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold transition-colors";

/** The ranked rows: rank, deal, account, grade, weighted value, urgency chip, reason, Open. */
export function FocusList({ list, showOwner }: { list: FocusListData; showOwner: boolean }) {
  const STAGE_LABEL = stageLabels(useStageConfig());
  const fmt = useFormat();
  if (!list.items.length) {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <EmptyState
          title="Nothing to focus on yet"
          text="When you have open deals, the ones to work first show up here, ranked."
          actions={
            <Link href="/pipeline" className={cn(pillLink, "bg-ink text-shell hover:opacity-90")}>
              Go to Pipeline
            </Link>
          }
        />
      </section>
    );
  }
  return (
    <section className="bg-card rounded-card p-3 md:p-4">
      <ol aria-label="Focus List" className="flex flex-col gap-2">
        {list.items.map((item) => (
          <li
            key={item.id}
            data-testid="focus-row"
            className="bg-soft grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 rounded-[20px] px-3.5 py-3.5 md:grid-cols-[auto_minmax(0,1fr)_auto] md:items-center md:px-4"
          >
            <span
              aria-label={`Rank ${item.rank}`}
              className={cn(
                "grid size-9 shrink-0 place-items-center rounded-full text-sm font-bold tabular-nums",
                item.rank === 1 ? "bg-ink text-shell" : "bg-card",
              )}
            >
              {item.rank}
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-[15px] leading-tight font-semibold">{item.name}</span>
                <GradeBadge grade={item.grade} score={item.score || undefined} />
                <UrgencyChip urgency={item.urgency} />
              </div>
              <p className="text-mute text-xs">
                {[item.account, STAGE_LABEL[item.stage], showOwner ? item.owner : null]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <p
                data-testid="focus-reason"
                data-source={item.reasonSource ?? "template"}
                className="text-[13px] leading-snug"
              >
                {item.reasonSource === "ai" && (
                  <Sparkles
                    aria-label="Written by AI"
                    className="mr-1 inline size-3.5 align-[-2px]"
                  />
                )}
                {item.reason}
              </p>
            </div>
            <div className="col-span-2 flex items-center justify-between gap-3 md:col-span-1 md:justify-end">
              <span className="text-right">
                <span className="block text-base font-bold tabular-nums">
                  {fmt.moneyCompact(item.weightedValue)}
                </span>
                <span className="text-mute block text-[11px]">weighted</span>
              </span>
              <Link
                href={`/pipeline?open=${item.id}`}
                aria-label={`Open ${item.name}`}
                className={cn(pillLink, "bg-card hover:bg-line")}
              >
                Open
                <ArrowRight aria-hidden className="size-3.5" />
              </Link>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** "Closes in 12 days" (solid) or "Quiet 18 days" (outlined); nothing when the deal is calm. */
function UrgencyChip({ urgency }: { urgency: Urgency }) {
  if (!urgency.label) return null;
  const closing = urgency.kind === "CLOSING_SOON";
  const Icon = closing ? Clock : LifeBuoy;
  return (
    <span
      data-testid="urgency-chip"
      title={
        closing
          ? `Closing soon: counts ${urgency.factor} times in the ranking`
          : `Needs rescue: counts ${urgency.factor} times in the ranking`
      }
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-[3px] text-xs font-semibold whitespace-nowrap",
        closing ? "bg-ink text-shell border-ink" : "border-ink bg-card",
      )}
    >
      <Icon aria-hidden className="size-3" />
      {urgency.label}
    </span>
  );
}

export function FocusLoadError() {
  const router = useRouter();
  return (
    <section className="bg-card rounded-card p-4 md:p-[26px]">
      <ErrorState title="Couldn't load the Focus List" onRetry={() => router.refresh()} />
    </section>
  );
}
