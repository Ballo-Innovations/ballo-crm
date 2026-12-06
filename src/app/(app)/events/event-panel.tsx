"use client";

// E21-13: one event's check-in. The QR code and link for self check-in, tap-in by name, and
// the list of who registered and who came. Walk-ins (self check-ins that matched no one) can be
// linked to a person.

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Link2, Pencil, Trash2, UserPlus, X } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { useWord } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
import { useFormat } from "@/components/shared/organisation-locale";
import { Pill } from "@/components/shared/pills";
import { qrSvgPath } from "@/lib/qr";
import { cn } from "@/lib/utils";
import {
  checkInAction,
  deleteEventAction,
  linkWalkInAction,
  registerAction,
  removeAttendeeAction,
  searchPeopleAction,
} from "@/modules/events/actions";
import type { AttendeeRow, EventDetail, PersonOption } from "@/modules/events/types";

import { EventForm } from "./event-form";

export type OpenEvent = EventDetail & {
  checkInLink: string;
  startsAtWall: string;
  endsAtWall: string;
};

export function EventPanel({ event, canManage }: { event: OpenEvent; canManage: boolean }) {
  const w = useWord();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [busy, start] = useTransition();
  const noun = w("event", { lower: true });

  function act(work: () => Promise<{ ok: boolean; error?: { message: string } }>, done?: string) {
    start(async () => {
      const res = await work();
      if (!res.ok) {
        notify.error(res.error?.message ?? "That didn't work. Try again.");
        return;
      }
      if (done) notify.success(done);
      router.refresh();
    });
  }

  if (editing) return <EventForm event={event} onDone={() => setEditing(false)} />;

  const s = event.summary;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap gap-2" data-testid="event-summary">
        <Pill strong>{`${s.attended} came`}</Pill>
        <Pill>{`${s.registered} on the list`}</Pill>
        {s.registered > 0 && <Pill>{`${s.rate}% turnout`}</Pill>}
        {s.left !== null && <Pill>{`${s.left} places left`}</Pill>}
      </div>

      {canManage && <TapIn eventId={event.id} busy={busy} act={act} />}

      <Attendees event={event} canManage={canManage} busy={busy} act={act} />

      <CheckInCode link={event.checkInLink} title={event.title} />

      {canManage && (
        <div className="flex flex-wrap gap-2">
          <AppButton variant="tertiary" size="sm" onClick={() => setEditing(true)}>
            <Pencil aria-hidden className="size-3.5" /> {`Edit ${noun}`}
          </AppButton>
          <AppButton
            variant="destructive"
            size="sm"
            disabled={busy}
            onClick={() => {
              if (!window.confirm(`Delete ${event.title} and its attendance?`)) return;
              start(async () => {
                const res = await deleteEventAction(event.id);
                if (!res.ok) return void notify.error(res.error.message);
                notify.success(`${event.title} deleted`);
                router.push("/events");
                router.refresh();
              });
            }}
          >
            <Trash2 aria-hidden className="size-3.5" /> Delete
          </AppButton>
        </div>
      )}
    </div>
  );
}

type Act = (
  work: () => Promise<{ ok: boolean; error?: { message: string } }>,
  done?: string,
) => void;

/** Find a person by name and check them in (or register them ahead). */
function TapIn({ eventId, busy, act }: { eventId: string; busy: boolean; act: Act }) {
  const w = useWord();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<PersonOption[] | null>(null);

  useEffect(() => {
    if (q.trim().length < 2) {
      setFound(null);
      return;
    }
    const t = setTimeout(async () => {
      const res = await searchPeopleAction(eventId, q);
      setFound(res.ok ? res.data : []);
    }, 250);
    return () => clearTimeout(t);
  }, [q, eventId, busy]);

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="tap-in" className="text-[15px] font-bold">
        Check someone in
      </label>
      <input
        id="tap-in"
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={`Type a name to find a ${w("contact", { lower: true })}`}
        className="bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none"
      />
      {found && found.length === 0 && (
        <p className="text-mute pl-2 text-sm">Nobody else by that name.</p>
      )}
      {found && found.length > 0 && (
        <ul className="flex flex-col gap-1" data-testid="tap-results">
          {found.map((p) => (
            <li
              key={p.id}
              className="bg-main flex flex-wrap items-center gap-2 rounded-2xl px-3 py-2"
            >
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{p.name}</span>
                {p.detail && <span className="text-mute block text-xs">{p.detail}</span>}
              </span>
              <AppButton
                size="sm"
                variant="tertiary"
                disabled={busy}
                onClick={() => act(() => registerAction(eventId, p.id), `${p.name} registered`)}
              >
                Register
              </AppButton>
              <AppButton
                size="sm"
                disabled={busy}
                onClick={() => {
                  act(() => checkInAction(eventId, p.id), `${p.name} checked in`);
                  setQ("");
                }}
              >
                <Check aria-hidden className="size-3.5" /> Check in
              </AppButton>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Attendees({
  event,
  canManage,
  busy,
  act,
}: {
  event: OpenEvent;
  canManage: boolean;
  busy: boolean;
  act: Act;
}) {
  const fmt = useFormat();
  const [linking, setLinking] = useState<AttendeeRow | null>(null);
  if (event.attendees.length === 0) {
    return (
      <p className="bg-main text-mute rounded-2xl px-4 py-3 text-sm">
        Nobody on the list yet. Check people in above, or show the QR code below.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-[15px] font-bold">Who&apos;s on the list</h3>
      <ul className="flex flex-col gap-1" data-testid="attendees">
        {event.attendees.map((a) => (
          <li
            key={a.id}
            className="bg-main flex flex-wrap items-center gap-2 rounded-2xl px-3 py-2"
          >
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{a.name}</span>
              <span className="text-mute block text-xs">
                {a.status === "ATTENDED"
                  ? `Came${a.checkedInAt ? ` at ${fmt.time(a.checkedInAt)}` : ""}${a.source === "SELF" ? ", checked in themselves" : ""}`
                  : "Registered"}
                {!a.contactId && " · walk-in, not linked to anyone"}
              </span>
            </span>
            {canManage && a.status === "REGISTERED" && a.contactId && (
              <AppButton
                size="sm"
                disabled={busy}
                onClick={() =>
                  act(() => checkInAction(event.id, a.contactId!), `${a.name} checked in`)
                }
              >
                <Check aria-hidden className="size-3.5" /> Check in
              </AppButton>
            )}
            {canManage && !a.contactId && (
              <AppButton size="sm" variant="tertiary" onClick={() => setLinking(a)}>
                <UserPlus aria-hidden className="size-3.5" /> Link
              </AppButton>
            )}
            {canManage && (
              <button
                type="button"
                aria-label={`Take ${a.name} off the list`}
                disabled={busy}
                onClick={() =>
                  act(() => removeAttendeeAction(a.id), `${a.name} taken off the list`)
                }
                className="hover:bg-soft text-mute grid size-8 place-items-center rounded-full"
              >
                <X aria-hidden className="size-4" />
              </button>
            )}
          </li>
        ))}
      </ul>
      {linking && (
        <LinkWalkIn
          eventId={event.id}
          walkIn={linking}
          busy={busy}
          onDone={() => setLinking(null)}
          act={act}
        />
      )}
    </div>
  );
}

function LinkWalkIn({
  eventId,
  walkIn,
  busy,
  onDone,
  act,
}: {
  eventId: string;
  walkIn: AttendeeRow;
  busy: boolean;
  onDone: () => void;
  act: Act;
}) {
  const [found, setFound] = useState<PersonOption[] | null>(null);
  useEffect(() => {
    void searchPeopleAction(eventId, walkIn.name.split(" ").slice(-1)[0] ?? walkIn.name).then((r) =>
      setFound(r.ok ? r.data : []),
    );
  }, [eventId, walkIn.name]);
  return (
    <div
      className="bg-card border-line flex flex-col gap-2 rounded-2xl border p-3"
      data-testid="link-walk-in"
    >
      <p className="text-sm font-semibold">{`Who is ${walkIn.name}?`}</p>
      {found === null ? (
        <p className="text-mute text-sm">Looking for people with that name…</p>
      ) : found.length === 0 ? (
        <p className="text-mute text-sm">
          No one by that surname. Add them as a person first, then link them here.
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {found.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  act(
                    () => linkWalkInAction(walkIn.id, p.id),
                    `${walkIn.name} linked to ${p.name}`,
                  );
                  onDone();
                }}
                className="hover:bg-soft w-full rounded-xl px-3 py-2 text-left text-sm"
              >
                <span className="font-semibold">{p.name}</span>
                {p.detail && <span className="text-mute"> · {p.detail}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" onClick={onDone} className="text-mute self-start text-sm underline">
        Cancel
      </button>
    </div>
  );
}

/** The self check-in QR code and link, to show on a screen or print at the door. */
function CheckInCode({ link, title }: { link: string; title: string }) {
  const qr = useMemo(() => qrSvgPath(link), [link]);
  const [copied, setCopied] = useState(false);
  return (
    <section
      aria-labelledby="qr-h"
      className="bg-main flex flex-col items-center gap-3 rounded-2xl p-4 text-center sm:flex-row sm:items-start sm:text-left"
    >
      <svg
        role="img"
        aria-label={`QR code to check in to ${title}`}
        viewBox={`0 0 ${qr.size} ${qr.size}`}
        className="size-40 shrink-0 rounded-xl bg-white"
        shapeRendering="crispEdges"
        data-testid="qr"
      >
        <path d={qr.path} fill="#000" />
      </svg>
      <div className="flex min-w-0 flex-col gap-2">
        <h3 id="qr-h" className="text-[15px] font-bold">
          Self check-in
        </h3>
        <p className="text-mute text-sm">
          People scan this with their phone camera and type their name. It works from two hours
          before the start until two hours after the end.
        </p>
        <div className="flex flex-wrap justify-center gap-2 sm:justify-start">
          <AppButton
            size="sm"
            variant="tertiary"
            onClick={async () => {
              await navigator.clipboard.writeText(link).catch(() => undefined);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            {copied ? (
              <Check aria-hidden className="size-3.5" />
            ) : (
              <Copy aria-hidden className="size-3.5" />
            )}
            {copied ? "Copied" : "Copy link"}
          </AppButton>
          <a
            href={link}
            target="_blank"
            rel="noreferrer"
            className={cn(
              "bg-soft hover:bg-line inline-flex h-[34px] items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold",
            )}
          >
            <Link2 aria-hidden className="size-3.5" /> Open check-in page
          </a>
        </div>
      </div>
    </section>
  );
}
