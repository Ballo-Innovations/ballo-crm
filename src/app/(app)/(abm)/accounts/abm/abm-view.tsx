"use client";

import { useCallback, useOptimistic, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ChevronDown,
  ChevronsUpDown,
  Flag,
  ListChecks,
  Search,
  Send,
  Star,
  TrendingUp,
  Users,
} from "lucide-react";
import { Tier, type CommitteeRole } from "@prisma/client";

import { useFeature, useVocabulary, useWord } from "@/components/industry/industry-provider";
import { SectionHeader } from "@/components/shell/section-header";
import { KpiCard } from "@/components/shared/kpi-card";
import {
  KitMenu,
  KitMenuContent,
  KitMenuItem,
  KitMenuLabel,
  KitMenuRadioGroup,
  KitMenuRadioItem,
  KitMenuTrigger,
} from "@/components/shared/kit-menu";
import { useFormat } from "@/components/shared/organisation-locale";
import { EmptyState, ErrorState, LoadingVeil, NoResults } from "@/components/shared/page-states";
import { cn } from "@/lib/utils";
import type { CampaignKey } from "@/modules/campaigns/service";
import { abmParamsToQuery, naturalSortDir } from "@/modules/abm/service";
import {
  STRATEGIC_TIERS,
  type AbmParams,
  type AbmSortKey,
  type StrategicListResult,
  type StrategicRow,
} from "@/modules/abm/types";

import { KEY_COLS, KeyAccountRow, type ModalPanel, type OpenAccount } from "./key-account-parts";
import { KeyAccountModal, type AbmDetailState } from "./key-account-modal";

export type { AbmDetailState };

/** One "Message a role" play: the committee role it reaches and how many people that is. */
export type RoleCampaign = { key: CampaignKey; role: CommitteeRole; title: string; count: number };

const SORTS: { key: AbmSortKey; label: string; hint: string; committee?: boolean }[] = [
  { key: "arr", label: "ARR", hint: "Biggest first" },
  { key: "pipeline", label: "Open pipeline", hint: "Biggest first" },
  { key: "coverage", label: "Committee coverage", hint: "Least covered first", committee: true },
  { key: "plan", label: "Plan progress", hint: "Least done first" },
  { key: "engagement", label: "Engagement", hint: "Most engaged first" },
  { key: "name", label: "Name", hint: "A to Z" },
];

/**
 * The key accounts tab (E3-03, page review 16 Dec 2026, option A "Coverage list"): the Tier 1
 * and Tier 2 accounts in one list grouped by tier, with committee coverage on each account's
 * biggest open deal and its plan progress. The URL is the state; a row opens the account in the
 * modal, on the committee or the plan.
 */
export function AbmView({
  params,
  result,
  openId,
  detail,
  canEdit,
  campaigns,
}: {
  params: AbmParams;
  result: StrategicListResult | "error";
  openId: string | null;
  detail: AbmDetailState;
  /** May add people to committees (records.edit). */
  canEdit: boolean;
  campaigns: RoleCampaign[];
}) {
  const w = useWord();
  const TIER = useVocabulary().labels.tier;
  const committeeOn = useFeature("buyingCommittee");
  const router = useRouter();
  const urlPanel = useSearchParams().get("panel");
  const [pending, startTransition] = useTransition();
  const [drawerPending, startDrawer] = useTransition();
  const [view, setView] = useOptimistic(params);
  const [openView, setOpenView] = useOptimistic(openId);
  const [panel, setPanel] = useState<ModalPanel>(urlPanel === "plan" ? "plan" : "committee");
  const [addPerson, setAddPerson] = useState(false);
  const [q, setQ] = useState(params.q);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ view: params, open: openId, panel });
  const seen = useRef({ params, openId });
  if (seen.current.params !== params || seen.current.openId !== openId) {
    seen.current = { params, openId };
    latest.current = { ...latest.current, view: params, open: openId };
  }

  const accounts = w("account", { lower: true, plural: true });

  function href(p: AbmParams, open: string | null, at: ModalPanel) {
    const query = abmParamsToQuery(p);
    if (open) query.open = open;
    if (open && at === "plan") query.panel = "plan";
    // The visible URL is /accounts?tab=abm (next.config.ts rewrites it to this route).
    return `/accounts?${new URLSearchParams(query).toString()}`;
  }

  function go(next: Partial<AbmParams>) {
    const merged = { ...latest.current.view, ...next };
    latest.current = { ...latest.current, view: merged };
    const url = href(merged, latest.current.open, latest.current.panel);
    startTransition(() => {
      setView(merged);
      router.replace(url, { scroll: false });
    });
  }

  function setOpen(id: string | null, at: ModalPanel) {
    latest.current = { ...latest.current, open: id, panel: at };
    const url = href(latest.current.view, id, at);
    startDrawer(() => {
      setOpenView(id);
      router.replace(url, { scroll: false });
    });
  }

  const openAccount: OpenAccount = (id, at = "committee", add = false) => {
    setPanel(at);
    setAddPerson(add);
    setOpen(id, at);
  };

  function choosePanel(at: ModalPanel) {
    setPanel(at);
    latest.current = { ...latest.current, panel: at };
    // Only the URL changes: the account is already loaded.
    window.history.replaceState(null, "", href(latest.current.view, latest.current.open, at));
  }

  function onSearch(v: string) {
    setQ(v);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => go({ q: v.trim() }), 300);
  }

  function resetAll() {
    setQ("");
    if (timer.current) clearTimeout(timer.current);
    go({ q: "", tier: [], who: undefined, needs: undefined });
  }

  const onAddPersonDone = useCallback(() => setAddPerson(false), []);

  const header = (
    <SectionHeader
      actions={committeeOn && campaigns.length > 0 ? <MessageRole campaigns={campaigns} /> : null}
    />
  );

  if (result === "error") {
    return (
      <>
        {header}
        <section className="bg-card rounded-card p-4 md:p-[26px]">
          <ErrorState
            title={`We could not load your key ${accounts}`}
            text="Your data is safe. This is usually a dropped connection, so try again in a moment."
            onRetry={() => router.refresh()}
          />
        </section>
      </>
    );
  }

  const modal = (
    <KeyAccountModal
      open={!!openView}
      loading={drawerPending && openView !== openId}
      detail={detail}
      row={result.rows.find((r) => r.id === openView) ?? null}
      panel={panel}
      onPanel={choosePanel}
      addPerson={addPerson}
      onAddPersonDone={onAddPersonDone}
      committeeOn={committeeOn}
      onClose={() => {
        setAddPerson(false);
        setOpen(null, "committee");
      }}
      onRetry={() => router.refresh()}
    />
  );

  if (result.grandTotal === 0) {
    return (
      <>
        {header}
        <section className="bg-card rounded-card p-4 md:p-[26px]">
          <EmptyState
            title={`No key ${accounts} yet`}
            text={`Key ${accounts} are the few worth a plan of their own: who decides there, what you want from them this year and the tasks to get it. Set an ${w("account", { lower: true })}'s tier to Tier 1 or Tier 2 to add it here.`}
            actions={
              <Link
                href="/accounts"
                className="bg-ink text-shell inline-flex h-10 items-center rounded-full px-5 text-sm font-semibold"
              >
                View all {accounts}
              </Link>
            }
          />
        </section>
        {modal}
      </>
    );
  }

  const s = result.summary;
  const all = result.tierCounts[Tier.TIER1] + result.tierCounts[Tier.TIER2];
  const tabs: { key: Tier | null; label: string; n: number }[] = [
    { key: null, label: "All", n: all },
    ...STRATEGIC_TIERS.map((t) => ({ key: t, label: TIER[t], n: result.tierCounts[t] })),
  ];
  const tierOn = view.tier.length === 1 ? view.tier[0]! : null;
  const sorts = SORTS.filter((x) => committeeOn || !x.committee);
  const sortNow = sorts.find((x) => x.key === view.sort);
  const groups = STRATEGIC_TIERS.map((t) => ({
    tier: t,
    rows: result.rows.filter((r) => r.tier === t),
  })).filter((g) => g.rows.length > 0);
  const filtered = !!(view.q || view.tier.length || view.who === "me" || view.needs);

  return (
    <>
      {header}

      <div
        className={cn("grid grid-cols-2 gap-3", committeeOn ? "md:grid-cols-4" : "md:grid-cols-3")}
      >
        <KpiCard
          icon={Star}
          highlight
          value={s.total}
          label={
            <>
              Key {accounts}
              <br />
              {s.tier1} {TIER[Tier.TIER1]} · {s.tier2} {TIER[Tier.TIER2]}
            </>
          }
        />
        <PipelineKpi summary={s} />
        {committeeOn && (
          <KpiCard
            icon={Users}
            value={s.avgCoverage === null ? "None" : `${s.avgCoverage}%`}
            label={
              <>
                Average committee coverage
                <br />
                {s.fullyMapped} of {s.withDeals} fully mapped
              </>
            }
          />
        )}
        <KpiCard
          icon={ListChecks}
          value={
            <>
              {s.plans}
              <small className="text-mute text-base font-semibold"> of {s.total}</small>
            </>
          }
          label={
            <>
              Have a plan
              <br />
              <span className={cn(s.overdue > 0 && "text-danger font-semibold")}>
                {s.overdue} with overdue tasks
              </span>
            </>
          }
        />
      </div>

      <section
        aria-label={`Key ${accounts}`}
        className="bg-card rounded-card @container/ka min-w-0 p-4 md:p-[26px]"
      >
        <div className="mb-3.5 flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Tier"
            className="bg-soft inline-flex max-w-full shrink-0 gap-0.5 overflow-x-auto rounded-full p-1 [scrollbar-width:none]"
          >
            {tabs.map((t) => {
              const on = tierOn === t.key;
              return (
                <button
                  key={t.label}
                  type="button"
                  aria-pressed={on}
                  onClick={() => go({ tier: t.key ? [t.key] : [] })}
                  className={cn(
                    "inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold whitespace-nowrap transition-colors",
                    on ? "bg-ink text-shell" : "text-mute hover:text-ink",
                  )}
                >
                  {t.label}
                  <span
                    className={cn(
                      "rounded-full px-1.5 text-xs font-bold tabular-nums",
                      on ? "bg-shell/20 text-shell" : "bg-card text-ink",
                    )}
                  >
                    {t.n}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="mb-3.5 flex flex-wrap items-center gap-2">
          <label className="text-mute focus-within:border-ink bg-soft focus-within:bg-card flex h-10 w-full min-w-0 items-center gap-2 rounded-full border-[1.5px] border-transparent px-4 md:w-[300px]">
            <Search aria-hidden className="size-4 shrink-0" />
            <input
              type="search"
              value={q}
              onChange={(e) => onSearch(e.target.value)}
              placeholder={`Search name, ${w("sector", { lower: true })}, city or owner`}
              aria-label={`Search key ${accounts}`}
              autoComplete="off"
              className="text-ink placeholder:text-mute min-w-0 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
          <div
            role="group"
            aria-label="Owner"
            className="bg-soft inline-flex shrink-0 gap-0.5 rounded-full p-1"
          >
            {(
              [
                ["all", "Everyone"],
                ["me", "Mine"],
              ] as const
            ).map(([k, label]) => {
              const on = (view.who ?? "all") === k;
              return (
                <button
                  key={k}
                  type="button"
                  aria-pressed={on}
                  onClick={() => go({ who: k === "me" ? "me" : undefined })}
                  className={cn(
                    "inline-flex h-[30px] items-center rounded-full px-3 text-[13px] font-semibold transition-colors",
                    on ? "bg-ink text-shell" : "text-mute hover:text-ink",
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            aria-pressed={!!view.needs}
            onClick={() => go({ needs: view.needs ? undefined : true })}
            title={
              committeeOn
                ? `No economic buyer on the biggest open ${w("deal", { lower: true })}, no plan, or overdue tasks`
                : "No plan, or overdue tasks"
            }
            className={cn(
              "inline-flex h-10 shrink-0 items-center gap-2 rounded-full px-4 text-[13px] font-semibold transition-colors",
              view.needs ? "bg-ink text-shell" : "bg-soft hover:bg-line",
            )}
          >
            <Flag aria-hidden className="size-4" />
            Needs attention
            <span
              className={cn(
                "rounded-full px-1.5 text-xs font-bold tabular-nums",
                view.needs ? "bg-shell/20 text-shell" : "bg-card text-ink",
              )}
            >
              {result.attentionCount}
            </span>
          </button>
          <span className="flex-1" />
          <span aria-live="polite" className="text-mute text-[13px] whitespace-nowrap">
            {result.total} key{" "}
            {w("account", { lower: true, plural: result.total !== 1 })}
          </span>
          <KitMenu>
            <KitMenuTrigger
              aria-label={`Sort: ${sortNow?.label ?? "custom"}`}
              className="bg-soft hover:bg-line inline-flex h-10 shrink-0 items-center gap-2 rounded-full px-4 text-[13px] font-semibold transition-colors"
            >
              <ChevronsUpDown aria-hidden className="size-4" />
              {sortNow?.label ?? "Sort"}
            </KitMenuTrigger>
            <KitMenuContent>
              <KitMenuLabel>Sort by</KitMenuLabel>
              <KitMenuRadioGroup
                value={sortNow?.key ?? ""}
                onValueChange={(k) => {
                  const key = k as AbmSortKey;
                  go({ sort: key, dir: naturalSortDir(key) });
                }}
              >
                {sorts.map((x) => (
                  <KitMenuRadioItem key={x.key} value={x.key} hint={x.hint}>
                    {x.label}
                  </KitMenuRadioItem>
                ))}
              </KitMenuRadioGroup>
            </KitMenuContent>
          </KitMenu>
        </div>

        <LoadingVeil loading={pending} label={`Loading key ${accounts}`}>
          {result.total === 0 ? (
            view.q ? (
              <NoResults
                title={`No key ${accounts} match "${view.q}"`}
                text={`Search by name, ${w("sector", { lower: true })}, city or owner. ${w("account", { plural: true })} that are not key yet are on All ${accounts}.`}
                onClear={() => {
                  setQ("");
                  go({ q: "" });
                }}
              />
            ) : (
              <NoResults
                title="Nothing here"
                text={`No key ${accounts} match these filters.`}
                onClear={resetAll}
                clearLabel={`Show all key ${accounts}`}
              />
            )
          ) : (
            <div>
              <div
                aria-hidden
                className={cn(
                  "text-mute hidden min-h-7 items-center gap-x-3.5 px-[18px] pb-2 text-xs @min-[860px]/ka:grid",
                  committeeOn ? KEY_COLS.on : KEY_COLS.off,
                )}
              >
                <span>{w("account")}</span>
                {committeeOn && (
                  <span
                    title={`The four roles the score weighs, on the biggest open ${w("deal", { lower: true })}: economic buyer 40%, champion 30%, technical buyer 20%, procurement 10%`}
                  >
                    Buying committee
                  </span>
                )}
                <span>{w("account")} plan</span>
                <span className="hidden @min-[1080px]/ka:block">Engagement</span>
                <span className="text-right">ARR</span>
                <span className="text-right">Open {w("pipeline", { lower: true })}</span>
                <span className="text-center">Owner</span>
                <span />
              </div>
              <div className="flex flex-col gap-2">
                {groups.map((g) => (
                  <section
                    key={g.tier}
                    aria-labelledby={`ka-group-${g.tier}`}
                    className="flex flex-col gap-2"
                  >
                    <GroupHead id={`ka-group-${g.tier}`} label={TIER[g.tier]} rows={g.rows} />
                    <ul className="flex flex-col gap-2">
                      {g.rows.map((r) => (
                        <li key={r.id}>
                          <KeyAccountRow
                            row={r}
                            committeeOn={committeeOn}
                            canEdit={canEdit}
                            onOpen={openAccount}
                          />
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
              {filtered && (
                <p className="text-mute mt-3 text-xs">
                  {result.total} of {result.grandTotal} key{" "}
                  {w("account", { lower: true, plural: result.grandTotal !== 1 })} shown.{" "}
                  <button
                    type="button"
                    onClick={resetAll}
                    className="text-ink font-semibold underline-offset-4 hover:underline"
                  >
                    Show all
                  </button>
                </p>
              )}
            </div>
          )}
        </LoadingVeil>
      </section>

      {modal}
    </>
  );
}

function PipelineKpi({ summary: s }: { summary: StrategicListResult["summary"] }) {
  const w = useWord();
  const fmt = useFormat();
  return (
    <KpiCard
      icon={TrendingUp}
      value={fmt.moneyCompact(s.pipeline)}
      label={
        <>
          Open {w("pipeline", { lower: true })} in {s.openDeals}{" "}
          {w("deal", { lower: true, plural: s.openDeals !== 1 })}
          <br />
          {fmt.moneyCompact(s.arr)} ARR
        </>
      }
    />
  );
}

function GroupHead({ id, label, rows }: { id: string; label: string; rows: StrategicRow[] }) {
  const w = useWord();
  const fmt = useFormat();
  const arr = rows.reduce((t, r) => t + r.arr, 0);
  const pipeline = rows.reduce((t, r) => t + r.pipeline, 0);
  return (
    <div className="flex flex-wrap items-center gap-2 px-1 pt-2 first:pt-0">
      <h3 id={id} className="text-[15px] font-semibold">
        {label}
      </h3>
      <span className="bg-soft rounded-full px-2 py-px text-xs font-semibold tabular-nums">
        {rows.length}
      </span>
      <span className="text-mute ml-auto text-xs tabular-nums">
        {fmt.moneyCompact(arr)} ARR · {fmt.moneyCompact(pipeline)} open{" "}
        {w("pipeline", { lower: true })}
      </span>
    </div>
  );
}

/** The header menu that replaced the committee campaign chips: email one role on every committee. */
function MessageRole({ campaigns }: { campaigns: RoleCampaign[] }) {
  const w = useWord();
  const ROLE = useVocabulary().labels.committeeRole;
  return (
    <KitMenu>
      <KitMenuTrigger
        aria-label="Message a committee role"
        className="bg-card hover:bg-soft inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors"
      >
        <Send aria-hidden className="size-4" />
        <span className="hidden sm:inline">Message a role</span>
        <ChevronDown aria-hidden className="size-4" />
      </KitMenuTrigger>
      <KitMenuContent className="w-[340px]">
        <KitMenuLabel>
          Message one role on every key {w("account", { lower: true })}&apos;s committee
        </KitMenuLabel>
        {campaigns.map((c) => (
          <KitMenuItem
            key={c.key}
            icon={Send}
            href={`/messages?campaign=${c.key}`}
            hint={`${c.count} ${c.count === 1 ? "person" : "people"}: ${ROLE[c.role].toLowerCase()} on open ${w("deal", { lower: true, plural: true })}`}
          >
            {c.title}
          </KitMenuItem>
        ))}
      </KitMenuContent>
    </KitMenu>
  );
}
