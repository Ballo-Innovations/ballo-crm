"use client";

// E21-13: the events list (upcoming or past) and the modal that adds one or runs its check-in.

import Link from "next/link";
import { CalendarPlus, MapPin, Users } from "lucide-react";

import { useWord } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
import { DockedDrawer, useOpenParam } from "@/components/shared/docked-drawer";
import { useFormat } from "@/components/shared/organisation-locale";
import { EmptyState } from "@/components/shared/page-states";
import { cn } from "@/lib/utils";
import type { EventDetail, EventRow } from "@/modules/events/types";

import { EventForm } from "./event-form";
import { EventPanel, type OpenEvent } from "./event-panel";

export function EventsList({
  when,
  events,
  openId,
  open,
  canManage,
}: {
  when: "upcoming" | "past";
  events: EventRow[];
  openId: string | null;
  open:
    | (EventDetail & { checkInLink: string; startsAtWall: string; endsAtWall: string })
    | "missing"
    | null;
  canManage: boolean;
}) {
  const w = useWord();
  const fmt = useFormat();
  const [, setOpenId] = useOpenParam();
  const noun = w("event", { lower: true });
  const many = w("event", { plural: true, lower: true });

  const tabs = (
    <div role="tablist" aria-label="Show" className="bg-soft flex gap-1 rounded-full p-1">
      {(["upcoming", "past"] as const).map((t) => (
        <Link
          key={t}
          role="tab"
          aria-selected={when === t}
          href={t === "past" ? "/events?when=past" : "/events"}
          className={cn(
            "rounded-full px-4 py-1.5 text-sm font-semibold",
            when === t ? "bg-ink text-shell" : "hover:bg-line",
          )}
        >
          {t === "upcoming" ? "Upcoming" : "Past"}
        </Link>
      ))}
    </div>
  );
  const newButton = canManage && (
    <AppButton onClick={() => setOpenId("new")}>
      <CalendarPlus aria-hidden className="size-4" />
      {`New ${noun}`}
    </AppButton>
  );

  return (
    <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {tabs}
        {newButton}
      </div>
      {events.length === 0 ? (
        <EmptyState
          title={when === "upcoming" ? `No ${many} coming up` : `No past ${many} yet`}
          text={
            when === "upcoming"
              ? `Add ${noun === "event" ? "an event" : `a ${noun}`} to register people and check them in with a QR code.`
              : `${w("event", { plural: true })} you held show here with who came.`
          }
          actions={newButton}
        />
      ) : (
        <ul className="flex flex-col gap-2" data-testid="events">
          {events.map((e) => (
            <li key={e.id}>
              <button
                type="button"
                onClick={() => setOpenId(e.id)}
                className="bg-main hover:bg-soft flex w-full flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl px-4 py-3 text-left transition-colors"
              >
                <span className="bg-card flex w-14 shrink-0 flex-col items-center rounded-xl py-1.5 leading-tight">
                  <span className="text-mute text-[11px] font-semibold uppercase">
                    {fmt.weekday(e.startsAt).split(" ")[0]}
                  </span>
                  <span className="text-[15px] font-bold">
                    {fmt.date(e.startsAt, { year: false })}
                  </span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{e.title}</span>
                  <span className="text-mute flex flex-wrap gap-x-3 text-[13px]">
                    <span>
                      {e.kind} · {fmt.time(e.startsAt)}
                    </span>
                    {e.place && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin aria-hidden className="size-3.5" />
                        {e.place}
                      </span>
                    )}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold tabular-nums">
                  <Users aria-hidden className="size-4" />
                  {e.summary.attended} came
                  <span className="text-mute font-normal">
                    {" "}
                    of {e.summary.registered}
                    {e.capacity !== null ? ` (${e.capacity} places)` : ""}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <DockedDrawer
        open={openId === "new"}
        onClose={() => setOpenId(null)}
        title={`New ${noun}`}
        record={false}
      >
        <EventForm onDone={() => setOpenId(null)} />
      </DockedDrawer>
      <DockedDrawer
        open={!!openId && openId !== "new"}
        onClose={() => setOpenId(null)}
        title={open && open !== "missing" ? open.title : w("event")}
        subtitle={
          open && open !== "missing"
            ? `${open.kind} · ${fmt.weekday(open.startsAt)}, ${fmt.time(open.startsAt)}${open.place ? ` · ${open.place}` : ""}`
            : undefined
        }
      >
        {open === "missing" ? (
          <p className="text-mute text-sm">{`That ${noun} isn't available. It may have been deleted.`}</p>
        ) : open ? (
          <EventPanel key={open.id} event={open as OpenEvent} canManage={canManage} />
        ) : null}
      </DockedDrawer>
    </section>
  );
}
