"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ErrorState } from "@/components/shared/page-states";
import { saveDashboardKpisAction } from "@/modules/dashboards/actions";
import {
  isKpiKey,
  KPI_CATALOGUE,
  KPI_KEYS,
  MAX_KPIS,
  type DashboardKey,
} from "@/modules/dashboards/kpis";

/** A figure built from the organisation's own stages, groups or offerings. */
export type OwnOption = { key: DashboardKey; type: string; name: string; label: string };

const OWN_ABOUT: Record<string, string> = {
  stage: "How many are at this stage now",
  sector: "How many you serve in this group",
  product: "How many are open for this offering",
};

/**
 * E21-03: Dashboard, Edit (moved from Settings). The figures on the executive dashboard, in order: add from the
 * catalogue or from your own stages, groups and offerings, move up or down, remove. Up to six.
 */
export function DashboardTab({
  kpis,
  own = [],
}: {
  kpis: DashboardKey[] | "error";
  own?: OwnOption[];
}) {
  if (kpis === "error") {
    return (
      <ErrorState
        title="The dashboard settings didn't load"
        text="Try again in a moment."
        onRetry={() => window.location.reload()}
      />
    );
  }
  return <Picker initial={kpis} own={own} />;
}

function Picker({ initial, own }: { initial: DashboardKey[]; own: OwnOption[] }) {
  const router = useRouter();
  const [list, setList] = useState<DashboardKey[]>(initial);
  const ownByKey = new Map(own.map((o) => [o.key, o]));
  const titleOf = (k: DashboardKey) =>
    isKpiKey(k) ? KPI_CATALOGUE[k].title : (ownByKey.get(k)?.label ?? "A figure no longer set up");
  const aboutOf = (k: DashboardKey) =>
    isKpiKey(k)
      ? KPI_CATALOGUE[k].about
      : ownByKey.has(k)
        ? OWN_ABOUT[ownByKey.get(k)!.type]
        : "Its stage, group or offering was removed. It is not shown.";
  const ownRest = own.filter((o) => !list.includes(o.key));
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, start] = useTransition();
  const changed = list.join() !== initial.join();
  const rest = KPI_KEYS.filter((k) => !list.includes(k as DashboardKey));
  const full = list.length >= MAX_KPIS;

  const move = (i: number, by: number) =>
    setList((l) => {
      const next = [...l];
      const [k] = next.splice(i, 1);
      next.splice(i + by, 0, k!);
      return next;
    });
  const save = () =>
    start(async () => {
      setProblem(null);
      const res = await saveDashboardKpisAction({ kpis: list });
      if (!res.ok) return void setProblem(res.error.message);
      notify.success("Dashboard saved");
      router.replace("/dashboard");
      router.refresh();
    });

  const iconBtn =
    "hover:bg-soft grid size-9 place-items-center rounded-full disabled:opacity-30 disabled:hover:bg-transparent";
  return (
    <section className="bg-card rounded-card flex flex-col gap-5 p-4 md:p-[26px]">
      <div>
        <h2 className="text-lg font-semibold">Dashboard figures</h2>
        <p className="text-mute mt-1 max-w-[70ch] text-sm">
          The figures at the top of everyone&apos;s dashboard, in this order. Pick up to {MAX_KPIS}{" "}
          that show how your organisation is doing.
        </p>
      </div>

      <ol className="flex flex-col gap-2" aria-label="Figures shown" data-testid="kpis-chosen">
        {list.map((k, i) => (
          <li key={k} className="bg-main flex items-center gap-2 rounded-2xl py-2 ps-4 pe-2">
            <span className="text-mute w-5 shrink-0 text-sm tabular-nums">{i + 1}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">{titleOf(k)}</span>
              <span className="text-mute block text-xs">{aboutOf(k)}</span>
            </span>
            <button
              type="button"
              className={iconBtn}
              disabled={i === 0}
              onClick={() => move(i, -1)}
              aria-label={`Move ${titleOf(k)} up`}
            >
              <ArrowUp aria-hidden className="size-4" />
            </button>
            <button
              type="button"
              className={iconBtn}
              disabled={i === list.length - 1}
              onClick={() => move(i, 1)}
              aria-label={`Move ${titleOf(k)} down`}
            >
              <ArrowDown aria-hidden className="size-4" />
            </button>
            <button
              type="button"
              className={iconBtn}
              disabled={list.length === 1}
              onClick={() => setList((l) => l.filter((x) => x !== k))}
              aria-label={`Remove ${titleOf(k)}`}
            >
              <X aria-hidden className="size-4" />
            </button>
          </li>
        ))}
      </ol>

      <div>
        <h3 className="text-[15px] font-semibold">Add a figure</h3>
        {full && (
          <p className="text-mute mt-1 text-sm">Six is the most. Remove one to add another.</p>
        )}
        <ul className="mt-2 flex flex-wrap gap-2" data-testid="kpis-available">
          {rest.map((k) => (
            <li key={k}>
              <button
                type="button"
                disabled={full}
                title={KPI_CATALOGUE[k].about}
                onClick={() => setList((l) => [...l, k])}
                className="border-line hover:bg-soft inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold disabled:opacity-40"
              >
                <Plus aria-hidden className="size-3.5" />
                {KPI_CATALOGUE[k].title}
              </button>
            </li>
          ))}
        </ul>
        {ownRest.length > 0 && (
          <>
            <h4 className="text-mute mt-4 text-sm font-semibold">From your own setup</h4>
            <ul className="mt-2 flex flex-wrap gap-2" data-testid="kpis-own-available">
              {ownRest.map((o) => (
                <li key={o.key}>
                  <button
                    type="button"
                    disabled={full}
                    title={OWN_ABOUT[o.type]}
                    onClick={() => setList((l) => [...l, o.key])}
                    className="border-line hover:bg-soft inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold disabled:opacity-40"
                  >
                    <Plus aria-hidden className="size-3.5" />
                    {o.label}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      {problem && (
        <p role="alert" className="text-danger text-sm">
          {problem}
        </p>
      )}
      <div className="flex gap-2">
        <AppButton variant="hero" onClick={save} loading={saving} disabled={!changed}>
          Save
        </AppButton>
        {changed && (
          <AppButton variant="ghost" onClick={() => setList(initial)} disabled={saving}>
            Undo changes
          </AppButton>
        )}
        <Link
          href="/dashboard"
          className="hover:bg-soft inline-flex h-11 items-center rounded-full px-5 text-sm font-semibold"
        >
          Close
        </Link>
      </div>
    </section>
  );
}
