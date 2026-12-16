"use client";

import { useRef, useState } from "react";
import { AlertTriangle, Bell, Check, Pencil, RefreshCw, Send } from "lucide-react";

import { useWord } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { NoResults } from "@/components/shared/page-states";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { shortTitle, signedCount, signerToRemind, stageTotals } from "@/modules/contracts/service";
import {
  RENEWAL_STAGES,
  RENEWAL_STAGE_LABEL,
  type RenewalItem,
  type RenewalStage,
} from "@/modules/contracts/types";

import {
  CaseChip,
  LeftChip,
  OwnerMenu,
  RenewalSearch,
  useWhen,
  type Owner,
  type RenewalActions,
} from "./renewal-parts";

export const HORIZONS = [30, 60, 90] as const;
export type Horizon = (typeof HORIZONS)[number];

const EMPTY: Record<RenewalStage, string> = {
  none: "Every renewal is started",
  draft: "No drafts waiting",
  out: "Nothing out for signature",
  signed: "None signed yet",
};

/**
 * Renewals, option C "Renewal board" (page review, 16 Dec 2026): a column per stage of the
 * renewal contract (Not started, Draft, Out for signature, Signed), each with its count and
 * value; lapsed ones lead their column in red. On phones the columns scroll sideways with
 * tabs to jump between them.
 */
export function RenewalsBoard({
  rows,
  q,
  onSearch,
  owners,
  meId,
  owner,
  onOwner,
  within,
  onWithin,
  onReset,
  onOpen,
  actions,
  canAct,
}: {
  rows: RenewalItem[];
  q: string;
  onSearch: (q: string) => void;
  owners: Owner[];
  meId: string;
  owner: string;
  onOwner: (v: string) => void;
  within: Horizon;
  onWithin: (h: Horizon) => void;
  onReset: () => void;
  onOpen: (id: string) => void;
  actions: RenewalActions;
  canAct: boolean;
}) {
  const fmt = useFormat();
  const w = useWord();
  const board = useRef<HTMLDivElement>(null);
  const [jump, setJump] = useState(0);
  const totals = stageTotals(rows);
  const whole = rows.reduce((a, r) => a + r.annualValue, 0) || 1;

  function onScroll() {
    const el = board.current;
    if (!el) return;
    const mid = el.scrollLeft + el.clientWidth / 2;
    const cols = [...el.querySelectorAll<HTMLElement>("[data-col]")];
    const i = cols.findIndex((c) => c.offsetLeft <= mid && c.offsetLeft + c.offsetWidth >= mid);
    if (i >= 0 && i !== jump) setJump(i);
  }

  function jumpTo(i: number) {
    setJump(i);
    board.current
      ?.querySelectorAll<HTMLElement>("[data-col]")
      [i]?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }

  const hint = (stage: RenewalStage) => {
    const t = totals[stage];
    if (stage === "none") {
      if (t.lapsed)
        return {
          late: true,
          text: `${t.lapsed} lapsed${t.within30 ? `, ${t.within30} within 30 days` : ""}`,
        };
      return {
        late: false,
        text: t.within30 ? `${t.within30} within 30 days` : "Start each one before 30 days",
      };
    }
    if (stage === "draft")
      return t.lapsed
        ? { late: true, text: `${t.lapsed} lapsed, not sent` }
        : { late: false, text: "Not sent yet" };
    if (stage === "out")
      return { late: false, text: `Waiting on the ${w("account", { lower: true })}` };
    return { late: false, text: "Renewed" };
  };

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <RenewalSearch value={q} onChange={onSearch} onCard />
        <OwnerMenu owners={owners} meId={meId} value={owner} onChange={onOwner} onCard />
        <span className="flex-1" />
        <div
          role="group"
          aria-label="Ends within"
          className="bg-card inline-flex shrink-0 items-center gap-0.5 rounded-full p-1"
        >
          <span aria-hidden className="text-mute px-2 text-[13px] max-md:hidden">
            Ends within
          </span>
          {HORIZONS.map((h) => (
            <button
              key={h}
              type="button"
              aria-pressed={within === h}
              onClick={() => onWithin(h)}
              className={cn(
                "inline-flex h-[30px] items-center rounded-full px-3 text-[13px] font-semibold whitespace-nowrap transition-colors",
                within === h ? "bg-ink text-shell" : "text-mute hover:text-ink",
              )}
            >
              {h} days
            </button>
          ))}
        </div>
      </div>

      {rows.length === 0 ? (
        <section className="bg-card rounded-card p-4 md:p-[26px]">
          {q.trim() ? (
            <NoResults
              title={`No renewals match "${q.trim()}"`}
              text={`Check the spelling, or search by the ${w("account", { lower: true })} name or the ${w("contract", { lower: true })} title.`}
              onClear={() => onSearch("")}
            />
          ) : (
            <NoResults
              title="Nothing here"
              text={`No renewals end within ${within} days for these filters.`}
              onClear={onReset}
              clearLabel="Show all renewals"
            />
          )}
        </section>
      ) : (
        <>
          <div role="group" aria-label="Jump to a column" className="flex gap-1.5 overflow-x-auto md:hidden">
            {RENEWAL_STAGES.map((stage, i) => (
              <button
                key={stage}
                type="button"
                aria-current={i === jump ? "true" : undefined}
                onClick={() => jumpTo(i)}
                className={cn(
                  "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium whitespace-nowrap transition-colors",
                  i === jump ? "bg-ink text-shell" : "bg-card hover:bg-line",
                )}
              >
                {RENEWAL_STAGE_LABEL[stage]}
                <span
                  className={cn(
                    "rounded-full px-1.5 text-xs font-semibold tabular-nums",
                    i === jump ? "bg-shell/20 text-shell" : "bg-soft text-mute",
                  )}
                >
                  {totals[stage].count}
                </span>
              </button>
            ))}
          </div>
          <div className="@container/bd">
            <div
              ref={board}
              onScroll={onScroll}
              className={cn(
                "grid items-start gap-3 @min-[560px]/bd:grid-cols-2 @min-[900px]/bd:grid-cols-4",
                "max-md:-mx-3 max-md:flex max-md:snap-x max-md:snap-mandatory max-md:gap-2.5 max-md:overflow-x-auto max-md:px-3 max-md:pb-2 max-md:[scrollbar-width:none]",
              )}
            >
              {RENEWAL_STAGES.map((stage) => {
                const items = rows.filter((r) => r.stage === stage);
                const t = totals[stage];
                const pct = Math.round((t.value / whole) * 100);
                const h = hint(stage);
                return (
                  <section
                    key={stage}
                    data-col={stage}
                    aria-labelledby={`renewal-col-${stage}`}
                    className="bg-card flex min-h-[200px] min-w-0 flex-col gap-2 rounded-3xl px-3 pt-3.5 pb-3 max-md:shrink-0 max-md:basis-[86%] max-md:snap-center"
                  >
                    <header className="px-1.5 pt-0.5 pb-1">
                      <div className="flex items-center gap-2">
                        <h2 id={`renewal-col-${stage}`} className="text-[15px] font-semibold">
                          {RENEWAL_STAGE_LABEL[stage]}
                        </h2>
                        <span className="bg-soft text-mute rounded-full px-2 py-px text-xs font-semibold tabular-nums">
                          {t.count}
                        </span>
                        <span className="ml-auto text-[13px] font-bold tabular-nums">
                          {t.count ? fmt.moneyCompact(t.value) : ""}
                        </span>
                      </div>
                      <p
                        className={cn(
                          "mt-0.5 flex min-h-5 items-center gap-1 text-xs",
                          h.late ? "text-danger font-semibold" : "text-mute",
                        )}
                      >
                        {h.late && <AlertTriangle aria-hidden className="size-3.5 shrink-0" />}
                        {h.text}
                      </p>
                      <div
                        role="img"
                        aria-label={`${pct}% of the value due`}
                        className="bg-line mt-2 h-1 overflow-hidden rounded-full"
                      >
                        <i className="bg-ink block h-full rounded-full" style={{ width: `${pct}%` }} />
                      </div>
                    </header>
                    {items.length ? (
                      <ul className="flex flex-col gap-2">
                        {items.map((r) => (
                          <li key={r.id}>
                            <Card item={r} onOpen={onOpen} actions={actions} canAct={canAct} />
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="border-bar2 text-mute rounded-2xl border-[1.5px] border-dashed px-3 py-[22px] text-center text-[13px]">
                        {EMPTY[stage]}
                      </p>
                    )}
                  </section>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function Card({
  item: r,
  onOpen,
  actions,
  canAct,
}: {
  item: RenewalItem;
  onOpen: (id: string) => void;
  actions: RenewalActions;
  canAct: boolean;
}) {
  const fmt = useFormat();
  const when = useWhen();
  const opener = useRef<HTMLButtonElement>(null);
  const title = shortTitle(r.title, r.accountName);
  const busy = actions.busyId === r.id;
  const d = r.renewal;
  const remindable = d ? signerToRemind(d.signers) : null;
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  const action = "bg-card hover:bg-shell";

  let foot: React.ReactNode = null;
  if (r.stage === "none") {
    foot = canAct && (
      <AppButton
        variant="tertiary"
        size="sm"
        icon={RefreshCw}
        loading={busy}
        className={cn(action, "ml-auto")}
        aria-label={`Start renewal for ${r.accountName}`}
        onClick={(e) => {
          stop(e);
          void actions.start(r, false).then((ok) => ok && opener.current?.focus());
        }}
      >
        Start renewal
      </AppButton>
    );
  } else if (r.stage === "draft" && d) {
    foot = (
      <>
        <span className="text-mute inline-flex items-center gap-1.5 text-xs whitespace-nowrap">
          <Pencil aria-hidden className="size-3.5" />
          Made {when(d.createdAt)}
        </span>
        {canAct && (
          <AppButton
            variant="tertiary"
            size="sm"
            icon={Send}
            className={cn(action, "ml-auto")}
            aria-label={`Send the renewal for ${r.accountName} for signature`}
            onClick={(e) => {
              stop(e);
              actions.send(r);
            }}
          >
            Send
          </AppButton>
        )}
      </>
    );
  } else if (r.stage === "out" && d) {
    foot = (
      <>
        <span className="text-mute text-xs whitespace-nowrap">
          {signedCount(d.signers)} of {d.signers.length} signed
        </span>
        {canAct && remindable && (
          <AppButton
            variant="tertiary"
            size="sm"
            icon={Bell}
            loading={busy}
            className={cn(action, "ml-auto")}
            aria-label={`Remind ${remindable.name} to sign`}
            onClick={(e) => {
              stop(e);
              void actions.remind(r);
            }}
          >
            Remind
          </AppButton>
        )}
      </>
    );
  } else if (d) {
    foot = (
      <span className="text-mute inline-flex items-center gap-1.5 text-xs whitespace-nowrap">
        <Check aria-hidden className="size-3.5" />
        {d.signedAt ? `Signed ${when(d.signedAt)}` : "Signed"}
      </span>
    );
  }

  return (
    <article
      onClick={() => onOpen(r.id)}
      className="bg-soft hover:bg-line rounded-row flex cursor-pointer flex-col gap-2.5 p-3 transition-colors"
    >
      <div className="flex items-start gap-2">
        <button
          ref={opener}
          type="button"
          onClick={(e) => {
            stop(e);
            onOpen(r.id);
          }}
          aria-label={`${r.accountName}, ${title}, ${r.days < 0 ? "ended" : "ends"} ${fmt.day(r.endDate)}`}
          className="min-w-0 flex-1 rounded-md text-left leading-tight"
        >
          <span className="line-clamp-2 font-semibold">{r.accountName}</span>
          <span className="text-mute block truncate text-xs">{title}</span>
        </button>
        <span className="text-sm font-bold whitespace-nowrap tabular-nums">
          {fmt.moneyCompact(r.annualValue)}
        </span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <LeftChip item={r} />
        <CaseChip cases={r.cases} />
      </div>
      <div className="flex min-h-[34px] items-center gap-2">
        <span title={r.owner.name} className="flex">
          <EntityAvatar name={r.owner.name} size={24} className="bg-card" />
        </span>
        {foot}
      </div>
    </article>
  );
}
