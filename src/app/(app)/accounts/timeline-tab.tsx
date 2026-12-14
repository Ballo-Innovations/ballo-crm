"use client";

import { useVocabulary } from "@/components/industry/industry-provider";
import { useTransition } from "react";
import {
  Building2,
  CalendarDays,
  Mail,
  MessageCircle,
  MessageSquare,
  Phone,
  Presentation,
  StickyNote,
  Users,
  type LucideIcon,
} from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { EmptyState, ErrorState, GhostRows, LoadingVeil } from "@/components/shared/page-states";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { groupTimeline } from "@/modules/accounts/service";
import {
  EVENT_TYPES,
  TIMELINE_PAGE,
  type TimelineEvent,
  type TimelineView,
} from "@/modules/accounts/types";

/** What the page loaded for the tab: the events, or an error. */
export type TimelineState = TimelineView | "error";

export const ICON: Record<TimelineEvent["type"], LucideIcon> = {
  DC_TOUR: Building2,
  DEMO: Presentation,
  EVENT: CalendarDays,
  MEETING: Users,
  CALL: Phone,
  EMAIL_IN: Mail,
  EMAIL_OUT: Mail,
  SMS: MessageSquare,
  WHATSAPP: MessageCircle,
  NOTE: StickyNote,
};

const DELIVERY_LABEL: Record<string, string> = {
  QUEUED: "Queued",
  SENT: "Sent",
  FAILED: "Failed",
};

function Row({ e }: { e: TimelineEvent }) {
  const EVENT_TYPE_LABEL = useVocabulary().labels.engagementType;
  const fmt = useFormat();
  const Icon = ICON[e.type];
  const summary = [EVENT_TYPE_LABEL[e.type], e.contact, e.createdBy && `by ${e.createdBy}`, e.body]
    .filter(Boolean)
    .join(" · ");
  return (
    <li className="hover:bg-soft flex items-start gap-3 rounded-2xl p-2 transition-colors">
      <span
        className={cn(
          "grid size-[34px] shrink-0 place-items-center rounded-full",
          e.points > 0 ? "bg-ink text-shell" : "bg-soft",
        )}
      >
        <Icon aria-hidden className="size-4" />
      </span>
      <div className="min-w-0 flex-1 leading-tight">
        <h4 className="truncate text-sm font-semibold">{e.title}</h4>
        <p className="text-mute truncate text-xs">{summary}</p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <time
          dateTime={new Date(e.occurredAt).toISOString()}
          title={fmt.dateTime(e.occurredAt)}
          className="text-mute text-xs"
        >
          {fmt.relative(e.occurredAt)}
        </time>
        {e.deliveryStatus && (
          <span
            data-testid="delivery-status"
            className={cn(
              "rounded-full border px-2 py-px text-xs font-semibold",
              e.deliveryStatus === "FAILED"
                ? "border-danger text-danger"
                : e.deliveryStatus === "SENT"
                  ? "border-ink"
                  : "border-line text-mute",
            )}
          >
            {DELIVERY_LABEL[e.deliveryStatus] ?? e.deliveryStatus}
          </span>
        )}
        {e.points > 0 && (
          <span className="bg-ink text-shell rounded-full px-2 py-px text-xs font-semibold tabular-nums">
            +{e.points}
          </span>
        )}
      </div>
    </li>
  );
}

/**
 * Account 360 Timeline tab (E2-05): every engagement event, newest first, in the weekly log of
 * the design system ("Activity timeline"), with type filter chips and "Show older". Logging
 * from here arrives with E1-06 and E3-01.
 */
export function TimelineTab({
  timeline,
  loading,
  onRetry,
}: {
  timeline: TimelineState | null;
  loading: boolean;
  onRetry: () => void;
}) {
  const EVENT_TYPE_LABEL = useVocabulary().labels.engagementType;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const fmt = useFormat();

  if (loading || timeline === null) return <GhostRows count={4} />;
  if (timeline === "error") {
    return (
      <ErrorState title="Timeline didn't load" text="Try again in a moment." onRetry={onRetry} />
    );
  }

  const selected = (params.get("types") ?? "").split(",").filter(Boolean);
  const total = Object.values(timeline.counts).reduce((a, b) => a + (b ?? 0), 0);

  function update(next: { types?: string[]; events?: number }) {
    const q = new URLSearchParams(params);
    if (next.types) {
      if (next.types.length) q.set("types", next.types.join(","));
      else q.delete("types");
      q.delete("events");
    }
    if (next.events) q.set("events", String(next.events));
    startTransition(() => router.replace(`${pathname}?${q.toString()}`, { scroll: false }));
  }

  if (total === 0) {
    return (
      <EmptyState
        title="No activity yet"
        text="Calls, meetings, demos and emails with this account will show here."
        actions={null}
      />
    );
  }

  const groups = groupTimeline(timeline.events, new Date(), fmt.timeZone);
  const chip = (on: boolean) =>
    cn(
      "h-8 rounded-full px-3 text-[13px] font-semibold transition-colors",
      on ? "bg-ink text-shell" : "bg-soft hover:bg-line",
    );

  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label="Filter by type" className="flex flex-wrap gap-1.5">
        <button
          type="button"
          aria-pressed={selected.length === 0}
          onClick={() => update({ types: [] })}
          className={chip(selected.length === 0)}
        >
          All types
        </button>
        {EVENT_TYPES.filter((t) => timeline.counts[t]).map((t) => {
          const on = selected.includes(t);
          return (
            <button
              key={t}
              type="button"
              aria-pressed={on}
              onClick={() =>
                update({ types: on ? selected.filter((x) => x !== t) : [...selected, t] })
              }
              className={chip(on)}
            >
              {EVENT_TYPE_LABEL[t]}{" "}
              <span className={cn("tabular-nums", !on && "text-mute")}>{timeline.counts[t]}</span>
            </button>
          );
        })}
      </div>

      <LoadingVeil loading={pending} label="Loading activity">
        {groups.length === 0 ? (
          <p className="text-mute py-6 text-center text-sm">No activity of these types.</p>
        ) : (
          <div className="flex flex-col gap-3">
            {groups.map((g) => (
              <section key={g.label} aria-label={g.label}>
                <h3 className="text-mute px-2 pb-1 text-xs font-semibold tracking-[0.06em] uppercase">
                  {g.label}
                </h3>
                <ul className="flex flex-col">
                  {g.items.map((e) => (
                    <Row key={e.id} e={e} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </LoadingVeil>

      {timeline.hasMore && (
        <button
          type="button"
          onClick={() =>
            update({ events: (Number(params.get("events")) || TIMELINE_PAGE) + TIMELINE_PAGE })
          }
          className="bg-soft hover:bg-line h-10 rounded-full text-sm font-semibold"
        >
          Show older
        </button>
      )}
    </div>
  );
}
