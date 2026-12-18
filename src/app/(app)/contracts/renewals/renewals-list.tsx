"use client";

import { useRef } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarDays,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  MoreHorizontal,
  RefreshCw,
  Workflow,
  type LucideIcon,
} from "lucide-react";

import { useWord } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import {
  KitMenu,
  KitMenuContent,
  KitMenuItem,
  KitMenuLabel,
  KitMenuSeparator,
  KitMenuTrigger,
} from "@/components/shared/kit-menu";
import { NoResults } from "@/components/shared/page-states";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { bucketTotals, renewalProgress, shortTitle } from "@/modules/contracts/service";
import {
  RENEWAL_BUCKETS,
  type RenewalBucket,
  type RenewalItem,
  type RenewalProgress,
} from "@/modules/contracts/types";

import {
  CaseChip,
  LeftChip,
  OwnerMenu,
  RenewalPill,
  RenewalSearch,
  SeverityPill,
  nDays,
  withArticle,
  type Owner,
  type RenewalActions,
} from "./renewal-parts";

const TILES: Record<RenewalBucket, { label: string; title: string; icon: LucideIcon }> = {
  late: { label: "Lapsed", title: "Lapsed", icon: AlertTriangle },
  "30": { label: "Within 30 days", title: "Ending within 30 days", icon: Clock },
  "60": { label: "31 to 60 days", title: "Ending in 31 to 60 days", icon: CalendarDays },
  "90": { label: "61 to 90 days", title: "Ending in 61 to 90 days", icon: CalendarDays },
};

const PROGRESS: { key: RenewalProgress | null; label: string }[] = [
  { key: null, label: "All" },
  { key: "start", label: "Not started" },
  { key: "progress", label: "In progress" },
  { key: "done", label: "Renewed" },
];

/** The row's columns from 900px of list width; narrower, a row stacks (see Row). */
const COLS =
  "@min-[900px]/rn:grid-cols-[minmax(190px,1.15fr)_104px_minmax(170px,1.35fr)_150px_28px_84px_34px] @min-[900px]/rn:gap-x-3.5";
/** Back to the next column in the wide grid. */
const AUTO = "@min-[900px]/rn:col-auto @min-[900px]/rn:row-auto";

const sum = (rows: readonly RenewalItem[]) => rows.reduce((a, r) => a + r.annualValue, 0);

/**
 * Renewals, option A "Due by when" (page review, 16 Dec 2026): the value at stake at the 90,
 * 60 and 30 day marks and what has lapsed, as tiles that filter the list; then the contracts
 * grouped by when they end, each with Start renewal until one is started.
 */
export function RenewalsList({
  rows,
  tileBase,
  progressBase,
  total,
  q,
  onSearch,
  owners,
  meId,
  owner,
  onOwner,
  bucket,
  onBucket,
  progress,
  onProgress,
  onReset,
  onOpen,
  actions,
  canAct,
  canDeal,
}: {
  /** After every filter. */
  rows: RenewalItem[];
  /** After the search and owner only: the tiles' totals. */
  tileBase: RenewalItem[];
  /** After the search, owner and tile: the progress counts. */
  progressBase: RenewalItem[];
  total: number;
  q: string;
  onSearch: (q: string) => void;
  owners: Owner[];
  meId: string;
  owner: string;
  onOwner: (v: string) => void;
  bucket: RenewalBucket | null;
  onBucket: (b: RenewalBucket | null) => void;
  progress: RenewalProgress | null;
  onProgress: (p: RenewalProgress | null) => void;
  onReset: () => void;
  onOpen: (id: string) => void;
  actions: RenewalActions;
  canAct: boolean;
  canDeal: boolean;
}) {
  const fmt = useFormat();
  const w = useWord();
  const contract = w("contract", { lower: true });
  const contracts = w("contract", { lower: true, plural: true });
  const tiles = bucketTotals(tileBase);
  const word = (n: number) => (n === 1 ? "renewal" : "renewals");

  return (
    <section aria-label="Renewals" className="bg-card rounded-card @container/rn p-4 md:p-[26px]">
      <div
        role="group"
        aria-label="Renewals by time left"
        className="mb-3.5 grid grid-cols-2 gap-2 md:mb-[18px] md:grid-cols-4 md:gap-2.5"
      >
        {RENEWAL_BUCKETS.map((b) => {
          const t = tiles[b];
          const late = b === "late";
          const on = bucket === b;
          const Icon = late && !t.count ? CheckCircle2 : TILES[b].icon;
          const sub = !t.count
            ? late
              ? "Nothing has lapsed"
              : `No ${contracts}`
            : late
              ? `${t.count} ended, not renewed`
              : `${t.count} ${t.count === 1 ? contract : contracts}, ${t.notStarted ? `${t.notStarted} not started` : "all started"}`;
          return (
            <button
              key={b}
              type="button"
              aria-pressed={on}
              onClick={() => onBucket(on ? null : b)}
              className={cn(
                "flex min-w-0 items-center gap-3 rounded-2xl px-3.5 py-3 text-left transition-[background-color,box-shadow] md:rounded-[18px] md:px-4 md:py-3.5",
                on ? "bg-card shadow-[inset_0_0_0_2px_var(--ink)]" : "bg-soft hover:bg-line",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "hidden size-10 shrink-0 place-items-center rounded-full md:grid",
                  on ? "bg-soft" : "bg-card",
                  late && t.count > 0 && "text-danger",
                )}
              >
                <Icon className="size-[18px]" />
              </span>
              <span className="flex min-w-0 flex-col gap-px">
                <span
                  className={cn("text-[13px] font-semibold", late && t.count > 0 && "text-danger")}
                >
                  {TILES[b].label}
                </span>
                <span className="text-xl leading-tight font-bold tracking-tight tabular-nums md:text-[22px]">
                  {t.count ? fmt.moneyCompact(t.value) : "None"}
                </span>
                <span className="text-mute text-xs leading-snug">{sub}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="mb-3.5 flex flex-wrap items-center gap-2">
        <RenewalSearch value={q} onChange={onSearch} />
        <div
          role="group"
          aria-label="Renewal progress"
          className="bg-soft inline-flex max-w-full shrink-0 gap-0.5 overflow-x-auto rounded-full p-1 [scrollbar-width:none]"
        >
          {PROGRESS.map((p) => {
            const on = progress === p.key;
            const n = p.key
              ? progressBase.filter((r) => renewalProgress(r.stage) === p.key).length
              : progressBase.length;
            return (
              <button
                key={p.label}
                type="button"
                aria-pressed={on}
                onClick={() => onProgress(p.key)}
                className={cn(
                  "inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold whitespace-nowrap transition-colors",
                  on ? "bg-ink text-shell" : "text-mute hover:text-ink",
                )}
              >
                {p.label}
                <span
                  className={cn(
                    "rounded-full px-1.5 text-xs font-bold tabular-nums",
                    on ? "bg-shell/20 text-shell" : "bg-card text-ink",
                  )}
                >
                  {n}
                </span>
              </button>
            );
          })}
        </div>
        <OwnerMenu owners={owners} meId={meId} value={owner} onChange={onOwner} />
        <span className="flex-1" />
        <span aria-live="polite" className="text-mute hidden text-[13px] whitespace-nowrap md:inline">
          {rows.length === total
            ? `${total} ${word(total)}`
            : `${rows.length} of ${total} ${word(total)}`}
        </span>
      </div>

      {rows.length === 0 ? (
        q.trim() ? (
          <NoResults
            title={`No renewals match "${q.trim()}"`}
            text={`Check the spelling, or search by the ${w("account", { lower: true })} name or the ${contract} title.`}
            onClear={() => onSearch("")}
          />
        ) : (
          <NoResults
            title="Nothing here"
            text="No renewals match these filters."
            onClear={onReset}
            clearLabel="Show all renewals"
          />
        )
      ) : (
        <div>
          <div
            aria-hidden
            className={cn(
              "text-mute hidden pr-3.5 pb-2 pl-[18px] text-xs whitespace-nowrap @min-[900px]/rn:grid",
              COLS,
            )}
          >
            <span>{w("account")}</span>
            <span>Ends</span>
            <span>Open cases</span>
            <span>Renewal</span>
            <span />
            <span className="justify-self-end">Annual value</span>
            <span />
          </div>
          {RENEWAL_BUCKETS.filter((b) => !bucket || b === bucket).map((b) => {
            const group = rows.filter((r) => r.bucket === b);
            if (!group.length) return null;
            const late = b === "late";
            const toStart = group.filter((r) => r.stage === "none").length;
            return (
              <section key={b} aria-labelledby={`renewals-${b}`} className="mt-5 first:mt-0">
                <header className="flex flex-wrap items-center gap-2 px-1 pb-2 md:px-1.5 md:pb-2.5">
                  <h2
                    id={`renewals-${b}`}
                    className={cn(
                      "inline-flex items-center gap-1.5 text-[15px] font-semibold",
                      late && "text-danger",
                    )}
                  >
                    {late && <AlertTriangle aria-hidden className="size-4" />}
                    {TILES[b].title}
                  </h2>
                  <span className="bg-soft text-mute rounded-full px-2 py-px text-xs font-semibold tabular-nums">
                    {group.length}
                  </span>
                  <span className={cn("text-mute text-[13px]", late && "max-md:hidden")}>
                    {late
                      ? "ended without a signed renewal"
                      : toStart
                        ? `${toStart} not started`
                        : "all started"}
                  </span>
                  <span className="ml-auto text-sm font-bold tabular-nums">
                    {fmt.moneyCompact(sum(group))}
                  </span>
                </header>
                <ul className="flex flex-col gap-2">
                  {group.map((r) => (
                    <li key={r.id}>
                      <Row
                        item={r}
                        onOpen={onOpen}
                        actions={actions}
                        canAct={canAct}
                        canDeal={canDeal}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}

/**
 * One contract. From 900px of list width its parts sit in the columns; narrower it stacks:
 * account, value and menu on top, then chips for the time left and the top case, the renewal
 * and the owner (on phones Start renewal takes the full width).
 */
function Row({
  item: r,
  onOpen,
  actions,
  canAct,
  canDeal,
}: {
  item: RenewalItem;
  onOpen: (id: string) => void;
  actions: RenewalActions;
  canAct: boolean;
  canDeal: boolean;
}) {
  const fmt = useFormat();
  const opener = useRef<HTMLButtonElement>(null);
  const title = shortTitle(r.title, r.accountName);
  const top = r.cases[0];
  const d = r.days;
  const busy = actions.busyId === r.id;

  /** From the menu: the row's own button takes the focus first, so closing the modal returns to it. */
  function openHere() {
    opener.current?.focus();
    onOpen(r.id);
  }

  function start(withDeal: boolean) {
    void actions.start(r, withDeal).then((ok) => {
      // The button goes once the draft exists: keep the keyboard on the row.
      if (ok) opener.current?.focus();
    });
  }

  return (
    <div
      onClick={() => onOpen(r.id)}
      className={cn(
        "bg-soft hover:bg-line rounded-row grid cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2.5 gap-y-2.5 py-3 pr-3 pl-3.5 text-sm transition-colors",
        "@min-[900px]/rn:min-h-16 @min-[900px]/rn:gap-y-0 @min-[900px]/rn:py-2.5 @min-[900px]/rn:pr-3.5 @min-[900px]/rn:pl-[18px]",
        COLS,
      )}
    >
      <div className={cn("col-start-1 row-start-1 flex min-w-0 items-center gap-3", AUTO)}>
        <EntityAvatar name={r.accountName} size={32} className="bg-card" />
        <button
          ref={opener}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpen(r.id);
          }}
          aria-label={`${r.accountName}, ${title}, ${d < 0 ? "ended" : "ends"} ${fmt.day(r.endDate)}`}
          className="min-w-0 rounded-md text-left leading-tight"
        >
          <span
            data-renewal-account
            className="block truncate font-semibold max-md:line-clamp-2 max-md:whitespace-normal"
          >
            {r.accountName}
          </span>
          <span className="text-mute block truncate text-xs max-md:whitespace-normal">
            {title}
          </span>
        </button>
      </div>

      <div className="col-span-3 row-start-2 flex flex-wrap items-center gap-1.5 @min-[900px]/rn:contents">
        {d < 0 ? (
          <span className="text-danger hidden flex-col text-[13px] leading-snug tabular-nums @min-[900px]/rn:flex">
            <span>Ended {fmt.day(r.endDate)}</span>
            <span className="text-xs font-semibold">{nDays(-d)} ago</span>
          </span>
        ) : (
          <span className="hidden flex-col text-[13px] leading-snug tabular-nums @min-[900px]/rn:flex">
            <span>{fmt.day(r.endDate)}</span>
            <span
              className={cn(
                "text-xs",
                r.bucket === "30" && r.stage !== "signed" ? "text-ink font-bold" : "text-mute",
              )}
            >
              {d === 0 ? "today" : `in ${nDays(d)}`}
            </span>
          </span>
        )}
        <LeftChip item={r} className="@min-[900px]/rn:hidden" />

        <span className="hidden min-w-0 @min-[900px]/rn:block">
          {top ? (
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="flex min-w-0 items-center gap-1.5 text-[13px]">
                <SeverityPill severity={top.severity} />
                <span className="min-w-0 truncate" title={top.subject}>
                  {top.subject}
                </span>
              </span>
              {r.cases.length > 1 && (
                <span className="text-mute pl-0.5 text-xs">and {r.cases.length - 1} more</span>
              )}
            </span>
          ) : (
            <span className="sr-only">No open cases</span>
          )}
        </span>
        <CaseChip cases={r.cases} className="@min-[900px]/rn:hidden" />

        <span className="flex items-center max-md:order-5 max-md:basis-full">
          {r.stage === "none" && canAct ? (
            <AppButton
              variant="secondary"
              size="sm"
              icon={RefreshCw}
              loading={busy}
              onClick={(e) => {
                e.stopPropagation();
                start(false);
              }}
              aria-label={`Start renewal for ${r.accountName}`}
              className="bg-card hover:bg-shell max-md:flex-1"
            >
              Start renewal
            </AppButton>
          ) : (
            <RenewalPill item={r} />
          )}
        </span>

        <span className="flex max-md:order-3 @max-[899px]/rn:ml-auto" title={r.owner.name}>
          <EntityAvatar name={r.owner.name} size={24} className="bg-card" />
        </span>
      </div>

      <span
        className={cn(
          "col-start-2 row-start-1 justify-self-end font-semibold tabular-nums",
          AUTO,
        )}
      >
        {fmt.moneyCompact(r.annualValue)}
      </span>

      <span
        className={cn("col-start-3 row-start-1", AUTO)}
        onClick={(e) => e.stopPropagation()}
      >
        <RowMenu item={r} onOpen={openHere} start={start} canAct={canAct} canDeal={canDeal} />
      </span>
    </div>
  );
}

function RowMenu({
  item: r,
  onOpen,
  start,
  canAct,
  canDeal,
}: {
  item: RenewalItem;
  onOpen: () => void;
  start: (withDeal: boolean) => void;
  canAct: boolean;
  canDeal: boolean;
}) {
  const w = useWord();
  const deal = w("deal", { lower: true });
  // Opening the modal from here: the menu must not pull the focus back to its button after.
  const handoff = useRef(false);
  const openDetails = () => {
    handoff.current = true;
    onOpen();
  };
  return (
    <KitMenu>
      <KitMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Actions for ${r.accountName}`}
          className="bg-card hover:bg-shell grid size-[34px] place-items-center rounded-full transition-colors"
        >
          <MoreHorizontal aria-hidden className="size-4" />
        </button>
      </KitMenuTrigger>
      <KitMenuContent
        onCloseAutoFocus={(e) => {
          if (!handoff.current) return;
          e.preventDefault();
          handoff.current = false;
        }}
      >
        <KitMenuLabel className="truncate">{r.accountName}</KitMenuLabel>
        <KitMenuItem icon={Eye} onSelect={openDetails}>
          Open the details
        </KitMenuItem>
        {r.stage === "none" ? (
          canAct && (
            <>
              <KitMenuItem icon={RefreshCw} onSelect={() => start(false)}>
                Start renewal
              </KitMenuItem>
              {canDeal && (
                <KitMenuItem
                  icon={Workflow}
                  onSelect={() => start(true)}
                  hint={`Adds a renewal ${deal} to the ${w("pipeline", { lower: true })} too`}
                >
                  Start renewal with {withArticle(deal)}
                </KitMenuItem>
              )}
            </>
          )
        ) : r.renewal ? (
          <KitMenuItem icon={FileText} href={`/contracts/${r.renewal.id}`}>
            Open the renewal draft
          </KitMenuItem>
        ) : null}
        {r.cases.length > 0 && (
          <KitMenuItem icon={AlertTriangle} onSelect={openDetails} trailing={r.cases.length}>
            See open cases
          </KitMenuItem>
        )}
        <KitMenuSeparator />
        <KitMenuItem icon={ArrowUpRight} href={`/contracts/${r.id}`}>
          Open the full {w("contract", { lower: true })}
        </KitMenuItem>
      </KitMenuContent>
    </KitMenu>
  );
}
