"use client";

import { useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CampaignStatus } from "@prisma/client";
import { CalendarDays, ChevronLeft, ChevronRight, Hourglass, Repeat } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { useFormat } from "@/components/shared/organisation-locale";
import { LoaderPill } from "@/components/shared/page-states";
import { toISODate } from "@/lib/dates";
import { cn } from "@/lib/utils";
import type { SequenceRow } from "@/modules/campaigns/sequences";
import {
  addMonths,
  defaultPick,
  monthGrid,
  monthKey,
  monthOf,
  monthTitle,
  placeOnDays,
  ratePct,
  type CampaignFilters,
  type DayEntry,
  type MonthRef,
} from "@/modules/campaigns/service";
import type { CampaignRow } from "@/modules/campaigns/types";

import { CampaignPanel, type DetailTab } from "./campaign-detail";
import {
  audLine,
  CHANNEL_ICON,
  ChannelIcon,
  int,
  plural,
  STATUS,
  StatusPill,
  useCampaignWords,
  useCampaigns,
} from "./campaign-bits";
import { filtered, NoMatch, Toolbar, useMatches } from "./campaign-list";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
/** From this width the selected campaign docks beside the month; below it opens as a modal. */
const DOCK_QUERY = "(min-width: 1100px)";

type Placed = { row: CampaignRow; at: Date; next: Date | null; status: CampaignStatus };

/**
 * Option C, "Calendar": the month with what went (and its reply rate), what is sending today and
 * carries on, what waits for approval and what is booked. On wide screens the selected campaign
 * docks on the right; on a phone the month becomes a day-by-day agenda.
 */
export function CampaignCalendar({
  rows,
  month,
  sequences,
  filters,
  onFilters,
  onOpen,
  onSequences,
}: {
  rows: CampaignRow[];
  month: MonthRef;
  sequences: SequenceRow[];
  filters: CampaignFilters;
  onFilters: (f: CampaignFilters) => void;
  onOpen: (id: string, tab?: DetailTab) => void;
  onSequences: () => void;
}) {
  const { now, rules } = useCampaigns();
  const tz = rules.timeZone;
  const fmt = useFormat();
  const words = useCampaignWords();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const [sel, setSel] = useState<string | null>(null);
  const [panelTab, setPanelTab] = useState<DetailTab>("results");
  const matches = useMatches(filters);

  const current = monthOf(now, tz);
  const isCurrent = monthKey(current) === monthKey(month);
  const title = monthTitle(month);
  const go = (m: MonthRef) => {
    const q = new URLSearchParams(params.toString());
    if (monthKey(m) === monthKey(current)) q.delete("month");
    else q.set("month", monthKey(m));
    q.delete("open");
    const s = q.toString();
    start(() => router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false }));
  };

  const list = rows.filter(matches);
  const byDay = placeOnDays<Placed>(
    list.map((r) => ({ row: r, at: r.at, next: r.next?.at ?? null, status: r.status })),
    tz,
  );
  const prefix = monthKey(month);
  const days = [...byDay.entries()]
    .filter(([key]) => key.startsWith(prefix))
    .sort(([a], [b]) => a.localeCompare(b));
  const inMonth = [
    ...new Map(
      days.flatMap(([, es]) => es.map((e) => [e.item.row.id, e.item.row] as const)),
    ).values(),
  ];
  const selected = inMonth.find((r) => r.id === sel) ?? defaultPick(inMonth);
  const todayKey = toISODate(now, { timeZone: tz });
  const active = sequences.filter((s) => s.active);
  const inSequences = active.reduce((n, s) => n + s.enrolled.active, 0);

  const pick = (id: string) => {
    if (window.matchMedia(DOCK_QUERY).matches) {
      if (id !== selected?.id) setPanelTab("results");
      setSel(id);
    } else onOpen(id);
  };
  const dayLabel = (key: string) => fmt.weekday(new Date(`${key}T12:00:00Z`));

  return (
    <div className="grid items-start gap-4 min-[1100px]:grid-cols-[minmax(0,1fr)_380px]">
      <section
        aria-label="Campaign calendar"
        className="bg-card rounded-card flex min-w-0 flex-col gap-3 p-3.5 sm:p-5"
      >
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex w-full items-center gap-1.5 sm:w-auto">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => go(addMonths(month, -1))}
              className="bg-soft hover:bg-line grid size-9 shrink-0 place-items-center rounded-full transition-colors"
            >
              <ChevronLeft aria-hidden className="size-4" />
            </button>
            <h2
              aria-live="polite"
              className="min-w-0 flex-1 text-center text-lg font-semibold sm:min-w-[160px] sm:flex-none"
            >
              {title}
            </h2>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => go(addMonths(month, 1))}
              className="bg-soft hover:bg-line grid size-9 shrink-0 place-items-center rounded-full transition-colors"
            >
              <ChevronRight aria-hidden className="size-4" />
            </button>
            {!isCurrent && (
              <AppButton size="sm" variant="tertiary" onClick={() => go(current)}>
                Today
              </AppButton>
            )}
          </div>
          <div className="min-w-0 flex-1 sm:ml-auto sm:flex-none">
            <Toolbar filters={filters} onChange={onFilters} compact />
          </div>
        </div>

        {active.length > 0 && (
          <button
            type="button"
            onClick={onSequences}
            className="bg-soft text-mute hover:bg-line flex w-full items-center gap-2.5 rounded-[14px] px-3 py-2.5 text-left text-[13px] transition-colors"
          >
            <Repeat aria-hidden className="text-ink size-4 shrink-0" />
            <span className="min-w-0 flex-1">
              <b className="text-ink font-semibold">
                {int(active.length)} {plural(active.length, "sequence", "sequences")} always on
              </b>
              , {int(inSequences)} {plural(inSequences, "person", "people")} in them now. They send
              by themselves, so they are not on the calendar.
            </span>
            <ChevronRight aria-hidden className="text-ink size-4 shrink-0" />
          </button>
        )}

        <div className={cn("relative", pending && "opacity-60")} aria-busy={pending}>
          {pending && (
            <div className="absolute inset-x-0 top-10 z-10 flex justify-center">
              <LoaderPill label={`Loading ${title}`} />
            </div>
          )}
          <div
            aria-hidden
            className="text-mute grid grid-cols-7 gap-1.5 px-1.5 pb-1.5 text-xs font-semibold max-[720px]:hidden"
          >
            {WEEKDAYS.map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1.5 max-[720px]:hidden">
            {monthGrid(month).map((d) => {
              const entries = d.inMonth ? (byDay.get(d.key) ?? []) : [];
              const today = d.key === todayKey;
              return (
                <div
                  key={d.key}
                  title={d.weekend ? "Campaigns do not start on Saturday or Sunday" : undefined}
                  className={cn(
                    "flex min-h-[108px] min-w-0 flex-col gap-1 rounded-[14px] border-[1.5px] p-1.5",
                    d.weekend ? "border-line border-dashed" : "bg-soft border-transparent",
                  )}
                >
                  <span className="flex min-h-[22px] items-center gap-1.5 px-0.5 text-[12.5px] font-semibold">
                    <span
                      className={cn(
                        today && "bg-ink text-shell rounded-full px-[7px] py-px",
                        !d.inMonth && "opacity-40",
                      )}
                    >
                      {d.day}
                    </span>
                    {today && <em className="text-mute text-[11px] not-italic">Today</em>}
                  </span>
                  {entries.map((e) => (
                    <Chip
                      key={`${e.item.row.id}${e.continues ? "c" : ""}`}
                      e={e}
                      selected={selected?.id === e.item.row.id}
                      onClick={() => pick(e.item.row.id)}
                    />
                  ))}
                </div>
              );
            })}
          </div>

          <div
            aria-hidden
            className="text-mute mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs max-[720px]:hidden"
          >
            <Legend className="bg-card ring-line ring-1 ring-inset">Sent, with reply rate</Legend>
            <Legend className="ring-ink ring-[1.5px] ring-inset">Sending now</Legend>
            <Legend className="ring-bar2 ring-[1.5px] ring-inset">Scheduled</Legend>
            <Legend className="bg-ink">Waiting for approval</Legend>
            <Legend className="border-bar2 border-[1.5px] border-dashed">
              Weekend: campaigns do not start
            </Legend>
          </div>

          {/* A phone: the month as a day-by-day list. */}
          <div className="flex flex-col gap-4 min-[721px]:hidden">
            {days.map(([key, entries]) => (
              <section key={key} aria-label={dayLabel(key)}>
                <h3 className="mx-1 mb-2 flex items-center gap-2 text-sm font-semibold">
                  {dayLabel(key)}
                  {key === todayKey && (
                    <span className="bg-soft text-mute rounded-full px-2 py-0.5 text-xs">
                      Today
                    </span>
                  )}
                </h3>
                <ul className="flex flex-col gap-1.5">
                  {entries.map((e) => {
                    const c = e.item.row;
                    return (
                      <li key={`${c.id}${e.continues ? "c" : ""}`}>
                        <button
                          type="button"
                          onClick={() => onOpen(c.id)}
                          className="bg-soft hover:bg-line grid w-full grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-2xl px-3 py-2.5 text-left transition-colors"
                        >
                          <ChannelIcon channel={c.channel} className="bg-card" />
                          <span className="min-w-0">
                            <b className="block truncate text-sm font-semibold">
                              {e.continues ? "Continues: " : ""}
                              {c.name}
                            </b>
                            <small className="text-mute block truncate text-xs">
                              {fmt.time(e.at)} · {audLine(c, words)}
                            </small>
                          </span>
                          <AgendaRight e={e} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>

          {days.length === 0 &&
            (filtered(filters) ? (
              <NoMatch
                filters={filters}
                where={title}
                onReset={() => onFilters({ q: "", channel: "all", mine: false })}
              />
            ) : (
              <div className="flex flex-col items-center px-4 py-8 text-center">
                <CalendarDays aria-hidden className="text-mute mb-3 size-8" />
                <h3 className="mb-1.5 text-lg font-semibold">Nothing in {title} yet</h3>
                <p className="text-mute mb-4 max-w-[360px] text-sm leading-normal">
                  Campaigns booked for {title.split(" ")[0]} show here, with the sequences running
                  alongside.
                </p>
                {!isCurrent && (
                  <AppButton variant="secondary" onClick={() => go(current)}>
                    Back to this month
                  </AppButton>
                )}
              </div>
            ))}
        </div>
      </section>

      <section
        aria-label="Selected campaign"
        className="bg-card rounded-card sticky top-4 hidden max-h-[calc(100dvh-32px)] overflow-y-auto p-[22px] min-[1100px]:block"
      >
        {selected ? (
          <CampaignPanel c={selected} tab={panelTab} onTab={setPanelTab} />
        ) : (
          <div className="flex flex-col items-center px-2 py-10 text-center">
            <CalendarDays aria-hidden className="text-mute mb-3 size-8" />
            <h3 className="mb-1.5 text-lg font-semibold">Nothing selected</h3>
            <p className="text-mute text-sm">Pick a campaign on the calendar to see it here.</p>
          </div>
        )}
      </section>
    </div>
  );
}

function Legend({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <i className={cn("inline-block h-[11px] w-4 rounded", className)} />
      {children}
    </span>
  );
}

const CHIP: Record<CampaignStatus, string> = {
  SENT: "bg-card",
  SENDING: "bg-card ring-ink ring-[1.5px] ring-inset",
  SCHEDULED: "ring-bar2 ring-[1.5px] ring-inset",
  PENDING_APPROVAL: "bg-ink text-shell",
  CANCELLED: "",
  DRAFT: "ring-line ring-1 ring-inset",
};

function Chip({
  e,
  selected,
  onClick,
}: {
  e: DayEntry<Placed>;
  selected: boolean;
  onClick: () => void;
}) {
  const fmt = useFormat();
  const c = e.item.row;
  const k = c.counts;
  const Icon = CHANNEL_ICON[c.channel];
  const gone = k.reached + k.failed;
  const right = e.continues
    ? `${int(k.queued)} left`
    : c.status === CampaignStatus.SENT
      ? ratePct(k.replied, k.reached)
      : c.status === CampaignStatus.SENDING
        ? `${gone + k.queued ? Math.round((gone / (gone + k.queued)) * 100) : 100}%`
        : c.status === CampaignStatus.CANCELLED
          ? "Stopped"
          : null;
  const wait = c.status === CampaignStatus.PENDING_APPROVAL && !e.continues;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={selected ? "true" : undefined}
      aria-label={`${c.name}, ${e.continues ? "continues" : STATUS[c.status].label}, ${fmt.weekday(e.at)} ${fmt.time(e.at)}`}
      className={cn(
        "flex w-full min-w-0 flex-col gap-px overflow-hidden rounded-[10px] px-[7px] py-[5px] text-left text-xs leading-tight transition-shadow",
        e.continues ? "border-ink border-[1.5px] border-dashed px-1.5 py-1" : CHIP[c.status],
        !wait && "hover:ring-bar2 hover:ring-[1.5px] hover:ring-inset",
        selected && "outline-ink outline-2 outline-offset-2",
      )}
    >
      <span
        className={cn(
          "flex min-w-0 flex-wrap items-center gap-x-1 font-semibold tabular-nums",
          wait ? "text-shell" : "text-mute",
        )}
      >
        <Icon aria-hidden className="size-3 shrink-0" />
        {fmt.time(e.at)}
        <span
          className={cn(
            "ml-auto inline-flex items-center font-bold whitespace-nowrap",
            wait ? "text-shell" : "text-ink",
          )}
        >
          {wait ? <Hourglass aria-hidden className="size-3" /> : right}
        </span>
      </span>
      <span
        className={cn(
          "truncate font-semibold",
          c.status === CampaignStatus.CANCELLED &&
            !e.continues &&
            "text-mute font-medium line-through",
        )}
      >
        {e.continues ? "Continues: " : ""}
        {c.name}
      </span>
    </button>
  );
}

function AgendaRight({ e }: { e: DayEntry<Placed> }) {
  const c = e.item.row;
  const k = c.counts;
  if (e.continues)
    return (
      <span className="text-mute text-right text-xs whitespace-nowrap">
        <b className="text-ink block text-base font-bold tabular-nums">{int(k.queued)}</b>
        left
      </span>
    );
  if (c.status === CampaignStatus.SENT)
    return (
      <span className="text-mute text-right text-xs whitespace-nowrap">
        <b className="text-ink block text-base font-bold tabular-nums">
          {ratePct(k.replied, k.reached)}
        </b>
        replied
      </span>
    );
  return <StatusPill status={c.status} />;
}
