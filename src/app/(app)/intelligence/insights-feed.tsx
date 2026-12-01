"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, Info, TrendingUp, X, type LucideIcon } from "lucide-react";
import type { InsightSeverity } from "@prisma/client";

import { notify } from "@/components/feedback/notify";
import { EmptyState, ErrorState, NoResults } from "@/components/shared/page-states";
import { cn } from "@/lib/utils";
import { dismissInsightAction } from "@/modules/intelligence/actions";
import type { InsightFeed } from "@/modules/intelligence/queries";

const SEVERITY: Record<InsightSeverity, { label: string; plural: string; icon: LucideIcon }> = {
  WARNING: { label: "Warning", plural: "Warnings", icon: AlertTriangle },
  OPPORTUNITY: { label: "Opportunity", plural: "Opportunities", icon: TrendingUp },
  INFO: { label: "Information", plural: "Information", icon: Info },
};
const ORDER: InsightSeverity[] = ["WARNING", "OPPORTUNITY", "INFO"];

/** The insights feed (E5-06): severity filter in the URL, a link to the records, dismiss. */
export function InsightsFeed({
  feed,
  severity,
  canDismiss,
}: {
  feed: InsightFeed;
  severity: InsightSeverity | null;
  canDismiss: boolean;
}) {
  const router = useRouter();
  const [, start] = useTransition();
  /** Dismissed here and not yet confirmed by the server: hidden at once. */
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const total = ORDER.reduce((n, s) => n + feed.counts[s], 0);
  const items = feed.items.filter((i) => !hidden.has(i.id));

  function dismiss(id: string, title: string) {
    setHidden((cur) => new Set(cur).add(id));
    start(async () => {
      const res = await dismissInsightAction(id, true);
      if (!res.ok) {
        setHidden((cur) => {
          const next = new Set(cur);
          next.delete(id);
          return next;
        });
        notify.error(res.error.message);
        return;
      }
      notify.undoable(`Dismissed: ${title}`, () => {
        void dismissInsightAction(id, false).then((r) => {
          if (!r.ok) notify.error(r.error.message);
          setHidden((cur) => {
            const next = new Set(cur);
            next.delete(id);
            return next;
          });
          router.refresh();
        });
      });
      router.refresh();
    });
  }

  if (total === 0) {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <EmptyState
          title="Nothing to flag"
          text="When the rules notice something in the pipeline, accounts or contracts, it shows up here."
          actions={null}
        />
      </section>
    );
  }

  const tab =
    "h-9 rounded-full px-4 text-sm font-semibold transition-colors inline-flex items-center gap-1.5";
  return (
    <section className="bg-card rounded-card flex flex-col gap-4 p-3 md:p-4">
      <nav aria-label="Filter by severity" className="flex flex-wrap gap-1.5">
        <Link
          href="/intelligence"
          aria-current={severity === null ? "page" : undefined}
          className={cn(tab, severity === null ? "bg-ink text-shell" : "bg-soft hover:bg-line")}
        >
          All
          <span className="text-xs tabular-nums opacity-70">{total}</span>
        </Link>
        {ORDER.map((s) => (
          <Link
            key={s}
            href={`/intelligence?severity=${s.toLowerCase()}`}
            aria-current={severity === s ? "page" : undefined}
            className={cn(tab, severity === s ? "bg-ink text-shell" : "bg-soft hover:bg-line")}
          >
            {SEVERITY[s].plural}
            <span className="text-xs tabular-nums opacity-70">{feed.counts[s]}</span>
          </Link>
        ))}
      </nav>

      {items.length === 0 ? (
        <NoResults
          title="No insights of this kind"
          text="Nothing is flagged at this severity right now."
          onClear={() => router.push("/intelligence")}
        />
      ) : (
        <ul aria-label="Insights" className="flex flex-col gap-2">
          {items.map((i) => {
            const Icon = SEVERITY[i.severity].icon;
            return (
              <li
                key={i.id}
                data-testid="insight"
                data-type={i.type}
                className="bg-soft flex items-start gap-3 rounded-[20px] px-3.5 py-3.5 md:px-4"
              >
                <span
                  className={cn(
                    "grid size-9 shrink-0 place-items-center rounded-full",
                    i.severity === "WARNING" ? "bg-ink text-shell" : "bg-card",
                  )}
                >
                  <Icon aria-hidden className="size-4" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p className="text-mute text-[11px] font-semibold tracking-[0.06em] uppercase">
                    {SEVERITY[i.severity].label}
                  </p>
                  <p className="text-[15px] leading-tight font-semibold">{i.title}</p>
                  <p className="text-[13px] leading-snug">{i.body}</p>
                  <Link
                    href={i.linkHref}
                    className="hover:bg-line bg-card mt-1 inline-flex h-[34px] w-fit items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold transition-colors"
                  >
                    View
                    <ArrowRight aria-hidden className="size-3.5" />
                  </Link>
                </div>
                {canDismiss && (
                  <button
                    type="button"
                    aria-label={`Dismiss: ${i.title}`}
                    onClick={() => dismiss(i.id, i.title)}
                    className="hover:bg-line bg-card grid size-9 shrink-0 place-items-center rounded-full transition-colors"
                  >
                    <X aria-hidden className="size-4" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function InsightsLoadError() {
  const router = useRouter();
  return (
    <section className="bg-card rounded-card p-4 md:p-[26px]">
      <ErrorState title="Couldn't load the insights" onRetry={() => router.refresh()} />
    </section>
  );
}
