import { MAIN_PIPELINE, type StageKey as Stage } from "@/modules/pipeline/types";
import Link from "next/link";

import { formatFor, type Formatter, type OrganisationLocale } from "@/lib/format";
import { DateField } from "@/components/shared/date-field";
import { KeptParams } from "@/components/shared/kept-params";
import { hrefWith, otherParams, type PageParams } from "@/components/shared/page-params";
import { formatRate } from "@/modules/dashboards/service";
import { formatDays, formatHours } from "@/modules/funnel/service";
import type { FunnelView } from "@/modules/funnel/types";
import { DEFAULT_VOCABULARY, word } from "@/modules/industry/service";
import type { Vocabulary } from "@/modules/industry/types";
import { sectorFilterOptions } from "@/modules/sectors/service";
import { CHANNEL_LABEL } from "@/modules/pipeline/intake/types";
import { LEAD_STATUS_LABEL } from "@/modules/pipeline/types";

const card = "bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]";
const field = "bg-soft h-10 rounded-full px-3 font-normal";

/** The funnel's own URL params; the rest of the dashboard's (the team) are carried through. */
const OWN = ["ffrom", "fto", "fowner", "fsector", "fsource", "fpipeline", "fd"] as const;

/** A link to the funnel with its own params set, keeping the dashboard's others (`keep`). */
function linkTo(view: FunnelView, drill: string | null, keep: [string, string][]): string {
  return hrefWith(
    "/dashboard/sales",
    keep,
    {
      ffrom: view.fromIso,
      fto: view.toIso,
      fowner: view.ownerId,
      fsector: view.sector,
      fsource: view.source,
      fpipeline: view.pipeline !== MAIN_PIPELINE ? view.pipeline : null,
      fd: drill,
    },
    drill ? "#funnel-records" : "#funnel-h",
  );
}

/**
 * Sales dashboard, Funnel (E17-02): deals opened and leads that came in between two dates. Stage
 * to stage conversion, median days in each stage, lead to deal and deal to won, time to first
 * touch, and lost reasons. Every figure links to the records behind it. It follows one
 * pipeline at a time, with a picker when the organisation has more than one (page review).
 */
export function FunnelSection({
  view,
  labels,
  locale,
  vocabulary = DEFAULT_VOCABULARY,
  params,
}: {
  view: FunnelView | "error";
  labels: Record<Stage, string>;
  /** The organisation's currency and time zone (E12-16). */
  locale: OrganisationLocale;
  /** The organisation's words (a pipeline, a sector), E20. */
  vocabulary?: Vocabulary;
  /** The dashboard's search params: the funnel's filters and links keep the others (the team). */
  params?: PageParams;
}) {
  const fmt = formatFor(locale);
  const keep = otherParams(params ?? {}, OWN);
  // The followed pipeline's names, won and lost under its own.
  const names = view === "error" ? labels : { ...labels, ...view.stageNames };
  return (
    <section aria-labelledby="funnel-h" className={card} data-funnel>
      <div className="flex flex-col gap-3">
        <div>
          <h2 id="funnel-h" className="text-lg font-semibold">
            Funnel by date range
          </h2>
          <p className="text-mute text-sm">
            {view === "error" || view.scope === "own"
              ? "Your deals opened and leads that came in"
              : view.scope === "team"
                ? "Your team's deals opened and leads that came in"
                : "Deals opened and leads that came in"}{" "}
            between the two dates, and what has happened to them since.
          </p>
        </div>
        {view !== "error" && <FunnelFilters view={view} vocabulary={vocabulary} params={params} />}
      </div>
      {view === "error" ? (
        <p className="text-danger text-sm" role="alert">
          The funnel didn&apos;t load. Reload the page to try again.
        </p>
      ) : view.dealToWon.deals === 0 && view.leadToDeal.leads === 0 ? (
        <p className="bg-soft rounded-2xl px-4 py-6 text-center text-sm" data-funnel-empty>
          No deals were opened and no leads came in between {fmt.day(view.fromIso)} and{" "}
          {fmt.day(view.toIso)}
          {view.ownerId || view.sector || view.source || view.pipeline !== MAIN_PIPELINE
            ? " with these filters"
            : ""}
          . Try a wider range.
        </p>
      ) : (
        <FunnelFigures view={view} labels={names} fmt={fmt} keep={keep} />
      )}
      {view !== "error" && view.drill && (
        <FunnelRecords view={view} labels={names} fmt={fmt} keep={keep} />
      )}
    </section>
  );
}

/**
 * The funnel's filters. The sector list is the organisation's own, archived sectors marked, as
 * every list filter offers it (page review), under the organisation's word for a sector.
 */
function FunnelFilters({
  view,
  vocabulary,
  params,
}: {
  view: FunnelView;
  vocabulary: Vocabulary;
  params: PageParams | undefined;
}) {
  return (
    <form
      method="get"
      action="/dashboard/sales#funnel-h"
      aria-label="Funnel filters"
      className="flex flex-wrap items-end gap-2 text-[13px] font-semibold"
    >
      <KeptParams params={params} own={OWN} />
      {view.pipelines.length > 1 && (
        <label className="flex flex-col gap-1">
          {word(vocabulary, "pipeline")}
          <select name="fpipeline" defaultValue={view.pipeline} className={field}>
            {view.pipelines.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <DateField name="ffrom" label="From" defaultValue={view.fromIso} />
      <DateField name="fto" label="To" defaultValue={view.toIso} />
      {view.owners.length > 0 && (
        <label className="flex flex-col gap-1">
          Owner
          <select name="fowner" defaultValue={view.ownerId ?? ""} className={field}>
            <option value="">{view.scope === "team" ? "Whole team" : "Everyone"}</option>
            {view.owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="flex flex-col gap-1">
        {word(vocabulary, "sector")}
        <select name="fsector" defaultValue={view.sector ?? ""} className={field}>
          <option value="">Any {word(vocabulary, "sector", { lower: true })}</option>
          {sectorFilterOptions(view.sectors).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        Source
        <select name="fsource" defaultValue={view.source ?? ""} className={field}>
          <option value="">Any source</option>
          {Object.entries(CHANNEL_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className="bg-ink text-shell h-10 rounded-full px-4">
        Show
      </button>
    </form>
  );
}

function Figure({
  href,
  label,
  value,
  note,
  testId,
}: {
  href: string;
  label: string;
  value: string;
  note: string;
  testId: string;
}) {
  return (
    <Link
      href={href}
      data-funnel-figure={testId}
      className="bg-soft hover:bg-line flex flex-col gap-1 rounded-2xl px-4 py-3 transition-colors"
    >
      <span className="text-mute text-xs font-semibold">{label}</span>
      <span className="text-[24px] font-bold tabular-nums">{value}</span>
      <span className="text-mute text-xs">{note}</span>
    </Link>
  );
}

function FunnelFigures({
  view,
  labels,
  fmt,
  keep,
}: {
  view: FunnelView;
  labels: Record<Stage, string>;
  fmt: Formatter;
  keep: [string, string][];
}) {
  const widest = Math.max(1, ...view.conversion.map((s) => s.reached));
  const longest = Math.max(1, ...view.timeInStage.map((s) => s.medianDays ?? 0));
  const last = view.conversion.length - 1;
  return (
    <>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Figure
          href={linkTo(view, "converted", keep)}
          testId="lead-to-deal"
          label="Lead to deal"
          value={formatRate(view.leadToDeal.rate)}
          note={`${view.leadToDeal.converted} of ${view.leadToDeal.leads} leads`}
        />
        <Figure
          href={linkTo(view, "won", keep)}
          testId="deal-to-won"
          label="Deal to won"
          value={formatRate(view.dealToWon.rate)}
          note={`${view.dealToWon.won} of ${view.dealToWon.deals} deals, ${view.dealToWon.lost} lost`}
        />
        <Figure
          href={linkTo(view, "touched", keep)}
          testId="first-touch"
          label="Lead to first touch"
          value={formatHours(view.firstTouch.medianHours)}
          note={`Median of ${view.firstTouch.touched} touched, ${view.firstTouch.untouched} waiting`}
        />
        <Figure
          href={linkTo(view, "deals", keep)}
          testId="deals-opened"
          label="Deals opened"
          value={String(view.dealToWon.deals)}
          note={`${view.leadToDeal.leads} leads came in`}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Stage to stage</h3>
          <ol aria-label="Stage to stage conversion" className="flex flex-col gap-1.5">
            {view.conversion.map((s, i) => (
              <li key={s.stage} data-conversion={s.stage}>
                <Link
                  href={linkTo(view, `reach:${s.stage}`, keep)}
                  className="group flex items-center gap-3"
                  aria-label={`${labels[s.stage]}: ${s.reached} deals${s.rate === null ? "" : `, ${formatRate(s.rate)} from the stage before`}`}
                >
                  <span className="w-20 shrink-0 truncate text-sm font-semibold">
                    {labels[s.stage]}
                  </span>
                  <span className="flex-1">
                    <span
                      className={`flex h-[30px] min-w-[46px] items-center justify-end rounded-full px-3 text-sm font-bold tabular-nums group-hover:opacity-80 ${i === last ? "bg-ink text-shell" : "bg-soft"}`}
                      style={{ width: `${Math.max(18, Math.round((s.reached / widest) * 100))}%` }}
                    >
                      {s.reached}
                    </span>
                  </span>
                  <span className="text-mute w-12 shrink-0 text-right text-xs tabular-nums">
                    {s.rate === null ? "" : formatRate(s.rate)}
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </div>
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Median days in each stage</h3>
          <ul aria-label="Median days in each stage" className="flex flex-col gap-1.5">
            {view.timeInStage.map((s) => (
              <li key={s.stage} data-stage-time={s.stage}>
                <Link
                  href={linkTo(view, `days:${s.stage}`, keep)}
                  className="group flex items-center gap-3"
                  aria-label={`${labels[s.stage]}: median ${formatDays(s.medianDays)} over ${s.deals} deals`}
                >
                  <span className="w-20 shrink-0 truncate text-sm font-semibold">
                    {labels[s.stage]}
                  </span>
                  <span className="bg-soft relative h-[22px] flex-1 rounded-full">
                    {s.medianDays !== null && (
                      <span
                        className="bg-chart-2 absolute inset-y-0 left-0 rounded-full group-hover:opacity-80"
                        style={{
                          width: `${Math.max(4, Math.round((s.medianDays / longest) * 100))}%`,
                        }}
                      />
                    )}
                  </span>
                  <span className="w-20 shrink-0 text-right text-sm tabular-nums">
                    {formatDays(s.medianDays)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <details className="text-sm">
        <summary className="cursor-pointer font-semibold">View as table</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[420px] text-sm" data-funnel-table>
            <caption className="sr-only">Funnel by stage</caption>
            <thead>
              <tr className="text-mute border-line border-b text-left text-xs">
                <th scope="col" className="py-2 font-semibold">
                  Stage
                </th>
                <th scope="col" className="py-2 text-right font-semibold">
                  Deals reached
                </th>
                <th scope="col" className="py-2 text-right font-semibold">
                  From the stage before
                </th>
                <th scope="col" className="py-2 text-right font-semibold">
                  Median days in stage
                </th>
              </tr>
            </thead>
            <tbody>
              {view.conversion.map((s) => {
                const t = view.timeInStage.find((x) => x.stage === s.stage);
                return (
                  <tr key={s.stage} className="border-line border-b last:border-0">
                    <th scope="row" className="py-2 text-left font-semibold">
                      {labels[s.stage]}
                    </th>
                    <td className="py-2 text-right tabular-nums">{s.reached}</td>
                    <td className="py-2 text-right tabular-nums">
                      {s.rate === null ? "-" : formatRate(s.rate)}
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      {t ? formatDays(t.medianDays) : "-"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>

      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">Lost reasons</h3>
        {view.lostReasons.length === 0 ? (
          <p className="text-mute text-sm" data-lost-empty>
            None of these deals has been lost.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[360px] text-sm" data-lost-reasons>
              <caption className="sr-only">Lost reasons by number of deals and value</caption>
              <thead>
                <tr className="text-mute border-line border-b text-left text-xs">
                  <th scope="col" className="py-2 font-semibold">
                    Reason
                  </th>
                  <th scope="col" className="py-2 text-right font-semibold">
                    Deals
                  </th>
                  <th scope="col" className="py-2 text-right font-semibold">
                    Value lost
                  </th>
                </tr>
              </thead>
              <tbody>
                {view.lostReasons.map((r) => (
                  <tr
                    key={r.reason}
                    data-lost-reason={r.reason}
                    className="border-line border-b last:border-0"
                  >
                    <th scope="row" className="py-2 text-left font-semibold">
                      <Link
                        href={linkTo(view, `reason:${r.reason}`, keep)}
                        className="hover:underline"
                      >
                        {r.reason}
                      </Link>
                    </th>
                    <td className="py-2 text-right tabular-nums">{r.count}</td>
                    <td className="py-2 text-right tabular-nums">{fmt.moneyCompact(r.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

function FunnelRecords({
  view,
  labels,
  fmt,
  keep,
}: {
  view: FunnelView;
  labels: Record<Stage, string>;
  fmt: Formatter;
  keep: [string, string][];
}) {
  const drill = view.drill!;
  return (
    <div
      id="funnel-records"
      className="border-line flex flex-col gap-2 border-t pt-4"
      data-funnel-records={drill.key}
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">
          {drill.title} <span className="text-mute font-normal">({drill.rows.length})</span>
        </h3>
        <Link href={linkTo(view, null, keep)} className="text-sm underline">
          Close list
        </Link>
      </div>
      {drill.rows.length === 0 ? (
        <p className="text-mute text-sm">No records behind this figure.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {drill.kind === "deal"
            ? drill.rows.map((d) => (
                <li key={d.id}>
                  <Link
                    href={`/pipeline?open=${d.id}`}
                    data-funnel-record={d.id}
                    className="bg-soft hover:bg-line flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 transition-colors"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{d.name}</span>
                      <span className="text-mute block truncate text-xs">
                        {d.account} · {labels[d.stage]} · {d.owner}
                      </span>
                    </span>
                    <span className="shrink-0 text-right text-sm tabular-nums">
                      {d.days === undefined ? fmt.moneyCompact(d.amount) : formatDays(d.days)}
                    </span>
                  </Link>
                </li>
              ))
            : drill.rows.map((l) => (
                <li key={l.id}>
                  <Link
                    href={`/leads?open=${l.id}`}
                    data-funnel-record={l.id}
                    className="bg-soft hover:bg-line flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 transition-colors"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{l.company}</span>
                      <span className="text-mute block truncate text-xs">
                        {LEAD_STATUS_LABEL[l.status]}
                      </span>
                    </span>
                    <span className="shrink-0 text-right text-sm tabular-nums">
                      {l.hours === undefined ? "" : formatHours(l.hours)}
                    </span>
                  </Link>
                </li>
              ))}
        </ul>
      )}
    </div>
  );
}
