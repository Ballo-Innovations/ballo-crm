"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, Info, TrendingUp, X, type LucideIcon } from "lucide-react";
import type { InsightSeverity } from "@prisma/client";

import { notify } from "@/components/feedback/notify";
import { SectorName } from "@/components/sectors/sectors-provider";
import { EmptyState, ErrorState, NoResults } from "@/components/shared/page-states";
import { hrefWith, otherParams, type PageParams } from "@/components/shared/page-params";
import { cn } from "@/lib/utils";
import { dismissInsightAction } from "@/modules/intelligence/actions";
import {
  BOARD_WORDS,
  groupInsightsByAccount,
  type BoardAccount,
  type BoardWords,
} from "@/modules/intelligence/insights/board";
import type { InsightRow } from "@/modules/intelligence/insights/types";

const SEVERITY: Record<InsightSeverity, { label: string; plural: string; icon: LucideIcon }> = {
  WARNING: { label: "Warning", plural: "Warnings", icon: AlertTriangle },
  OPPORTUNITY: { label: "Opportunity", plural: "Opportunities", icon: TrendingUp },
  INFO: { label: "Information", plural: "Information", icon: Info },
};
const ORDER: InsightSeverity[] = ["WARNING", "OPPORTUNITY", "INFO"];

/** An account on the board, with its money at stake already formatted on the server. */
export type BoardAccountView = BoardAccount & { atStakeLabel: string };

/**
 * The insights feed (E5-06), grouped under the account each insight concerns (Insights tab,
 * design E): the severity filter in the URL, a link to the records, dismiss. Insights with no
 * account sit in "Across the business". The filter keeps the page's other choices (the cards'
 * dates) in the URL, and the feed speaks the organisation's words ("By family").
 */
export function InsightsFeed({
  items: all,
  counts,
  accounts,
  severity,
  canDismiss,
  params = {},
  words = BOARD_WORDS,
}: {
  items: InsightRow[];
  counts: Record<InsightSeverity, number>;
  accounts: BoardAccountView[];
  severity: InsightSeverity | null;
  canDismiss: boolean;
  /** The page's search params, so the filter keeps the rest of the page. */
  params?: PageParams;
  /** The organisation's words, in lower case. */
  words?: BoardWords;
}) {
  const router = useRouter();
  const keep = otherParams(params, ["severity"]);
  const filterHref = (s: InsightSeverity | null) =>
    hrefWith("/intelligence", keep, { severity: s?.toLowerCase() });
  const [, start] = useTransition();
  /** Dismissed here and not yet confirmed by the server: hidden at once. */
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const total = ORDER.reduce((n, s) => n + counts[s], 0);
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const { groups, across } = useMemo(
    () =>
      groupInsightsByAccount(
        all.filter((i) => !hidden.has(i.id) && (!severity || i.severity === severity)),
        byId,
      ),
    [all, hidden, severity, byId],
  );

  function unhide(id: string) {
    setHidden((cur) => {
      const next = new Set(cur);
      next.delete(id);
      return next;
    });
  }

  function dismiss(id: string, title: string) {
    setHidden((cur) => new Set(cur).add(id));
    start(async () => {
      const res = await dismissInsightAction(id, true);
      if (!res.ok) {
        unhide(id);
        notify.error(res.error.message);
        return;
      }
      notify.undoable(`Dismissed: ${title}`, () => {
        void dismissInsightAction(id, false).then((r) => {
          if (!r.ok) notify.error(r.error.message);
          unhide(id);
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
          text={`When the rules notice something in ${words.scope}, it shows up here.`}
          actions={null}
        />
      </section>
    );
  }

  const tab =
    "h-9 rounded-full px-4 text-sm font-semibold transition-colors inline-flex items-center gap-1.5";
  const row = (i: InsightRow) => (
    <InsightItem
      key={i.id}
      insight={i}
      canDismiss={canDismiss}
      onDismiss={() => dismiss(i.id, i.title)}
    />
  );
  return (
    <section
      aria-labelledby="by-account-h"
      className="bg-card rounded-card flex min-w-0 flex-col gap-4 p-3 md:p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
        <h2 id="by-account-h" className="text-[17px] font-semibold">
          By {words.account.one}
        </h2>
        <p className="text-mute text-[13px]">Most money at stake first</p>
      </div>
      <nav aria-label="Filter by severity" className="flex flex-wrap gap-1.5">
        <Link
          href={filterHref(null)}
          aria-current={severity === null ? "page" : undefined}
          className={cn(tab, severity === null ? "bg-ink text-shell" : "bg-soft hover:bg-line")}
        >
          All
          <span className="text-xs tabular-nums opacity-70">{total}</span>
        </Link>
        {ORDER.map((s) => (
          <Link
            key={s}
            href={filterHref(s)}
            aria-current={severity === s ? "page" : undefined}
            className={cn(tab, severity === s ? "bg-ink text-shell" : "bg-soft hover:bg-line")}
          >
            {SEVERITY[s].plural}
            <span className="text-xs tabular-nums opacity-70">{counts[s]}</span>
          </Link>
        ))}
      </nav>

      {groups.length === 0 && across.length === 0 ? (
        <NoResults
          title="No insights of this kind"
          text="Nothing is flagged at this severity right now."
          onClear={() => router.push(filterHref(null))}
        />
      ) : (
        <div className="flex flex-col gap-3">
          {groups.map((g) => (
            <article
              key={g.account.id}
              data-testid="insight-account"
              aria-labelledby={`acc-${g.account.id}`}
              className="border-line flex flex-col gap-3 rounded-[20px] border p-3 md:p-4"
            >
              <header className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 id={`acc-${g.account.id}`} className="truncate text-[15px] font-semibold">
                    {g.account.name}
                  </h3>
                  <p className="text-mute text-[13px]">
                    <SectorName sector={g.account.sector} />
                    {g.account.atStake > 0 && (
                      <>
                        {", "}
                        <span className="text-ink font-semibold tabular-nums">
                          {byId.get(g.account.id)?.atStakeLabel}
                        </span>{" "}
                        in open {words.deals}
                      </>
                    )}
                  </p>
                </div>
                <Link
                  href={`/accounts?open=${g.account.id}`}
                  aria-label={`Open ${g.account.name}`}
                  className="border-line hover:bg-soft inline-flex h-[34px] shrink-0 items-center rounded-full border px-3.5 text-[13px] font-semibold"
                >
                  Open
                </Link>
              </header>
              <ul aria-label={`Insights on ${g.account.name}`} className="flex flex-col gap-2">
                {g.items.map(row)}
              </ul>
            </article>
          ))}
          {across.length > 0 && (
            <article
              data-testid="insight-across"
              aria-labelledby="across-h"
              className="border-line flex flex-col gap-3 rounded-[20px] border p-3 md:p-4"
            >
              <header>
                <h3 id="across-h" className="text-[15px] font-semibold">
                  Across the business
                </h3>
                <p className="text-mute text-[13px]">Not about a single {words.account.one}</p>
              </header>
              <ul aria-label="Insights across the business" className="flex flex-col gap-2">
                {across.map(row)}
              </ul>
            </article>
          )}
        </div>
      )}
    </section>
  );
}

function InsightItem({
  insight: i,
  canDismiss,
  onDismiss,
}: {
  insight: InsightRow;
  canDismiss: boolean;
  onDismiss: () => void;
}) {
  const Icon = SEVERITY[i.severity].icon;
  return (
    <li
      data-testid="insight"
      data-type={i.type}
      className="bg-soft flex items-start gap-3 rounded-[16px] px-3 py-3 md:px-3.5"
    >
      <span
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-full",
          i.severity === "WARNING" ? "bg-ink text-shell" : "bg-card",
        )}
      >
        <Icon aria-hidden className="size-4" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-mute text-xs font-semibold tracking-[0.06em] uppercase">
          {SEVERITY[i.severity].label}
        </p>
        <p className="text-[14px] leading-tight font-semibold">{i.title}</p>
        <p className="text-[13px] leading-snug">{i.body}</p>
        <Link
          href={i.linkHref}
          className="hover:bg-line bg-card mt-1 inline-flex h-[32px] w-fit items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold transition-colors"
        >
          View
          <ArrowRight aria-hidden className="size-3.5" />
        </Link>
      </div>
      {canDismiss && (
        <button
          type="button"
          aria-label={`Dismiss: ${i.title}`}
          onClick={onDismiss}
          className="hover:bg-line bg-card grid size-9 shrink-0 place-items-center rounded-full transition-colors"
        >
          <X aria-hidden className="size-4" />
        </button>
      )}
    </li>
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
