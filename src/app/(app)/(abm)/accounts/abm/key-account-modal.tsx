"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, CheckCircle2, Circle } from "lucide-react";

import { CommitteeEditor } from "@/components/abm/committee-map";
import { useVocabulary, useWord } from "@/components/industry/industry-provider";
import { useStageConfig } from "@/components/pipeline/stage-settings";
import { DockedDrawer } from "@/components/shared/docked-drawer";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { useFormat } from "@/components/shared/organisation-locale";
import { EmptyState, ErrorState, GhostRows } from "@/components/shared/page-states";
import { cn } from "@/lib/utils";
import { COMMITTEE_ROLE_WEIGHT, missingKeyRoles, planProgress } from "@/modules/abm/service";
import type { AbmAccountDetail, StrategicRow } from "@/modules/abm/types";
import { stageLabels } from "@/modules/pipeline/service";
import { KEY_COMMITTEE_ROLES } from "@/modules/pipeline/types";

import { AccountPlan } from "./account-plan";
import { CoverageMeter, type ModalPanel } from "./key-account-parts";

/** What the page loaded for `?open=`: the account, null (missing, hidden or Tier 3), or an error. */
export type AbmDetailState = AbmAccountDetail | null | "error";

/**
 * A key account in the centred modal (page review, 16 Dec 2026): two tabs, the buying committee
 * of each open deal (biggest first) and the account plan. Where buying committees are switched
 * off only the plan shows.
 */
export function KeyAccountModal({
  open,
  loading,
  detail,
  row,
  panel,
  onPanel,
  addPerson,
  onAddPersonDone,
  committeeOn,
  onClose,
  onRetry,
}: {
  open: boolean;
  loading: boolean;
  detail: AbmDetailState;
  /** The account's list row, for its figures; missing when the filters hide it. */
  row: StrategicRow | null;
  panel: ModalPanel;
  onPanel: (p: ModalPanel) => void;
  /** Open the committee editor's add form once the account has loaded. */
  addPerson: boolean;
  onAddPersonDone: () => void;
  committeeOn: boolean;
  onClose: () => void;
  onRetry: () => void;
}) {
  const w = useWord();
  const fmt = useFormat();
  const TIER = useVocabulary().labels.tier;
  const account = detail && detail !== "error" && !loading ? detail : null;
  const shown: ModalPanel = committeeOn ? panel : "plan";
  const body = useRef<HTMLDivElement>(null);
  const [dealId, setDealId] = useState<string | null>(null);
  const [seen, setSeen] = useState(account?.id);
  if (seen !== account?.id) {
    setSeen(account?.id);
    setDealId(null);
  }

  // "Add a person to the committee" from a row opens the shared editor's own add form.
  useEffect(() => {
    if (!addPerson || !account) return;
    if (shown === "committee") {
      const add = Array.from(body.current?.querySelectorAll("button") ?? []).find(
        (b) => b.textContent?.trim() === "Add committee member",
      );
      add?.click();
      requestAnimationFrame(() =>
        body.current
          ?.querySelector<HTMLElement>("form[aria-label='Add committee member'] select, form[aria-label='Add committee member'] button")
          ?.focus(),
      );
    }
    onAddPersonDone();
  }, [addPerson, account, shown, onAddPersonDone]);

  const plan = account?.plan ? planProgress(account.plan.playbook, fmt.isoDate(new Date())) : null;
  const main = account?.deals[0] ?? null;
  const mainCoverage = main ? Math.round(main.committee.coverage * 100) : null;

  const tabs: { key: ModalPanel; label: string; n: string }[] = [
    ...(committeeOn
      ? [
          {
            key: "committee" as const,
            label: "Buying committee",
            n: mainCoverage === null ? "None" : `${mainCoverage}%`,
          },
        ]
      : []),
    { key: "plan", label: `${w("account")} plan`, n: plan ? `${plan.done}/${plan.total}` : "None" },
  ];

  return (
    <DockedDrawer
      open={open}
      onClose={onClose}
      title={account?.name ?? `Key ${w("account", { lower: true })}`}
      subtitle={
        account ? `${account.sectorName} · ${TIER[account.tier]} · ${account.owner}` : undefined
      }
      avatar={account && <EntityAvatar name={account.name} size={40} />}
      tabs={
        account && (
          <div className="flex flex-col gap-3">
            {row && (
              <dl className="grid grid-cols-3 gap-2">
                <Figure label="ARR" value={fmt.money(row.arr)} compact={fmt.moneyCompact(row.arr)} />
                <Figure
                  label={`Open ${w("pipeline", { lower: true })}`}
                  value={fmt.money(row.pipeline)}
                  compact={fmt.moneyCompact(row.pipeline)}
                  sub={`${row.openDeals} open ${w("deal", { lower: true, plural: row.openDeals !== 1 })}`}
                />
                <Figure label="Engagement" value={`${row.engagementScore} of 100`} />
              </dl>
            )}
            {plan && plan.overdue > 0 && (
              <p className="text-danger text-xs font-semibold">
                {plan.overdue} overdue {plan.overdue === 1 ? "task" : "tasks"} in the plan
              </p>
            )}
            <div
              role="tablist"
              aria-label={`${account.name} sections`}
              className="flex flex-wrap gap-1.5"
              onKeyDown={(e) => {
                if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
                const i = tabs.findIndex((t) => t.key === shown);
                const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
                if (!next) return;
                onPanel(next.key);
                requestAnimationFrame(() =>
                  document.getElementById(`ka-tab-${next.key}`)?.focus(),
                );
              }}
            >
              {tabs.map((t) => (
                <button
                  key={t.key}
                  id={`ka-tab-${t.key}`}
                  type="button"
                  role="tab"
                  aria-selected={shown === t.key}
                  aria-controls="ka-panel"
                  tabIndex={shown === t.key ? 0 : -1}
                  onClick={() => onPanel(t.key)}
                  className={cn(
                    "inline-flex h-9 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors",
                    shown === t.key ? "bg-ink text-shell" : "bg-soft hover:bg-line",
                  )}
                >
                  {t.label}
                  <span
                    className={cn(
                      "rounded-full px-1.5 text-xs font-bold tabular-nums",
                      shown === t.key ? "bg-shell/20 text-shell" : "bg-card text-ink",
                    )}
                  >
                    {t.n}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )
      }
      footer={
        account && (
          <Link
            href={`/accounts/${encodeURIComponent(account.id)}`}
            className="text-ink inline-flex items-center gap-1.5 text-sm font-semibold underline-offset-4 hover:underline"
          >
            Open the full {w("account", { lower: true })} record
            <ArrowUpRight aria-hidden className="size-4" />
          </Link>
        )
      }
    >
      {loading ? (
        <GhostRows count={4} />
      ) : detail === "error" ? (
        <ErrorState
          title={`This ${w("account", { lower: true })} didn't load`}
          text="Something went wrong on our side. Try again in a moment."
          onRetry={onRetry}
        />
      ) : !account ? (
        <EmptyState
          title={`${w("account")} not available`}
          text="It may have been removed, it is not Tier 1 or 2, or it belongs to another team."
          actions={null}
        />
      ) : (
        <div
          ref={body}
          id="ka-panel"
          role="tabpanel"
          aria-labelledby={`ka-tab-${shown}`}
          className="flex flex-col gap-4"
        >
          {shown === "plan" ? (
            <AccountPlan
              key={account.id}
              accountId={account.id}
              plan={account.plan}
              heading={false}
            />
          ) : (
            <CommitteePanel account={account} dealId={dealId} onDeal={setDealId} />
          )}
        </div>
      )}
    </DockedDrawer>
  );
}

function Figure({
  label,
  value,
  compact,
  sub,
}: {
  label: string;
  value: string;
  /** Shown on phones, where the exact amount does not fit a third of the width. */
  compact?: string;
  sub?: string;
}) {
  return (
    <div className="bg-soft flex min-w-0 flex-col gap-0.5 rounded-2xl px-3 py-2.5">
      <dt className="text-mute truncate text-xs">{label}</dt>
      <dd className="truncate text-sm font-bold tabular-nums" title={value}>
        {compact ? (
          <>
            <span className="sm:hidden">{compact}</span>
            <span className="hidden sm:inline">{value}</span>
          </>
        ) : (
          value
        )}
      </dd>
      {sub && <dd className="text-mute truncate text-xs">{sub}</dd>}
    </div>
  );
}

function CommitteePanel({
  account,
  dealId,
  onDeal,
}: {
  account: AbmAccountDetail;
  dealId: string | null;
  onDeal: (id: string) => void;
}) {
  const w = useWord();
  const fmt = useFormat();
  const ROLE = useVocabulary().labels.committeeRole;
  const STAGE = stageLabels(useStageConfig());
  const deal = account.deals.find((d) => d.id === dealId) ?? account.deals[0];

  if (!deal) {
    return (
      <div className="bg-soft flex flex-col gap-1 rounded-[18px] p-4 text-sm">
        <p className="font-semibold">
          No open {w("deal", { lower: true, plural: true })} at {account.name}
        </p>
        <p className="text-mute">
          A buying committee belongs to a {w("deal", { lower: true })}. Add one in the{" "}
          {w("pipeline", { lower: true })} to map who decides.
        </p>
      </div>
    );
  }

  const coverage = Math.round(deal.committee.coverage * 100);
  const missing = missingKeyRoles(deal.committee.members);

  return (
    <>
      {account.deals.length > 1 ? (
        <div
          role="group"
          aria-label={`${w("deal", { plural: true })} at ${account.name}`}
          className="flex flex-wrap gap-1.5"
        >
          {account.deals.map((d) => {
            const on = d.id === deal.id;
            return (
              <button
                key={d.id}
                type="button"
                aria-pressed={on}
                onClick={() => onDeal(d.id)}
                className={cn(
                  "flex max-w-full min-w-0 flex-col items-start rounded-2xl px-3.5 py-2 text-left transition-colors",
                  on ? "bg-ink text-shell" : "bg-soft hover:bg-line",
                )}
              >
                <span className="max-w-full truncate text-sm font-semibold">{d.name}</span>
                <span className={cn("text-xs", on ? "text-shell/80" : "text-mute")}>
                  {STAGE[d.stage]} · {fmt.moneyCompact(d.amount)} ·{" "}
                  {Math.round(d.committee.coverage * 100)}% covered
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <p className="text-sm">
          {w("deal")}: <b className="font-semibold">{deal.name}</b>{" "}
          <span className="text-mute">
            · {STAGE[deal.stage]} · {fmt.money(deal.amount)}
          </span>
        </p>
      )}

      <div className="bg-soft rounded-[18px] px-4 py-3.5">
        <p className="text-mute mb-2.5 flex flex-wrap items-baseline gap-2 text-[13px]">
          <b className="text-ink text-[22px] font-bold tabular-nums">{coverage}%</b>
          {missing.length
            ? "covered on the four roles the score weighs."
            : "covered. All four roles the score weighs are mapped."}
        </p>
        <CoverageMeter missing={missing} onSoft className="h-3" />
        <ul className="text-mute mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {KEY_COMMITTEE_ROLES.map((r) => {
            const held = !missing.includes(r);
            const Icon = held ? CheckCircle2 : Circle;
            return (
              <li
                key={r}
                className={cn("inline-flex items-center gap-1.5", held && "text-ink font-semibold")}
              >
                <Icon aria-hidden className="size-3.5" />
                {ROLE[r]} <span className="tabular-nums">{Math.round(COMMITTEE_ROLE_WEIGHT[r] * 100)}%</span>
                <span className="sr-only">{held ? "mapped" : "missing"}</span>
              </li>
            );
          })}
        </ul>
      </div>

      <CommitteeEditor key={deal.id} committee={deal.committee} />
    </>
  );
}
