"use client";

// "From messages and calendar" on the Log engagement form: meetings, demos, events and tours that
// inbound messages mention or the person's calendar holds, with a customer, and nobody has logged
// yet. Log opens the filled form to check. The calendar's private link stays in this browser.

import { useVocabulary } from "@/components/industry/industry-provider";
import { useEffect, useState } from "react";

import { notify } from "@/components/feedback/notify";
import { useFormat } from "@/components/shared/organisation-locale";
import { calendarDraftsAction, engagementDraftsAction } from "@/modules/assist/actions";
import type { EngagementDraft } from "@/modules/assist/drafts";
import type { EngagementType } from "@prisma/client";

type State =
  { status: "loading" } | { status: "error" } | { status: "ready"; drafts: EngagementDraft[] };
type Cal =
  | { status: "off" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; drafts: EngagementDraft[]; from: "link" | "file" };

const CAL_KEY = "ballocrm.calendar-ics-link";

/** The calendar part: a saved private link, a link to save, or an .ics file read once. */
function useCalendar() {
  const [cal, setCal] = useState<Cal>({ status: "off" });
  const [link, setLink] = useState<string | null>(null);

  function load(input: { url?: string; ics?: string }, from: "link" | "file") {
    setCal({ status: "loading" });
    calendarDraftsAction(input)
      .then((res) => {
        if (res.ok) {
          setCal({ status: "ready", drafts: res.data, from });
          if (input.url) {
            window.localStorage.setItem(CAL_KEY, input.url);
            setLink(input.url);
          }
        } else setCal({ status: "error", message: res.error.message });
      })
      .catch(() => setCal({ status: "error", message: "Couldn't read the calendar. Try again." }));
  }

  useEffect(() => {
    const saved = window.localStorage.getItem(CAL_KEY);
    if (saved) {
      setLink(saved);
      load({ url: saved }, "link");
    }
  }, []);

  function forget() {
    window.localStorage.removeItem(CAL_KEY);
    setLink(null);
    setCal({ status: "off" });
  }
  return { cal, link, load, forget };
}

function CalendarConnect({ calendar }: { calendar: ReturnType<typeof useCalendar> }) {
  const [url, setUrl] = useState("");
  const { cal, link, load, forget } = calendar;
  const connect = () => {
    if (url.trim()) load({ url: url.trim() }, "link");
  };
  if (link) {
    return (
      <p className="text-mute flex flex-wrap items-center gap-x-2 text-[12px]">
        <span>
          Calendar connected
          {cal.status === "loading"
            ? ", reading it…"
            : cal.status === "ready"
              ? `, ${cal.drafts.length} to log`
              : ""}
        </span>
        <button type="button" onClick={forget} className="font-semibold underline">
          Disconnect
        </button>
      </p>
    );
  }
  return (
    <div className="bg-soft flex flex-col gap-2 rounded-2xl px-3.5 py-3 text-[13px]">
      <p className="font-semibold">Add your calendar</p>
      <p className="text-mute text-[12px]">
        Paste its private iCal link (Google: Settings, your calendar, &quot;Secret address in iCal
        format&quot;. Outlook: Publish calendar, ICS). It stays in this browser.
      </p>
      {/* Not a <form>: this view sits inside the Log engagement form, and forms cannot nest. */}
      <div className="flex gap-1.5">
        <input
          aria-label="Calendar iCal link"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              connect();
            }
          }}
          placeholder="https://calendar.google.com/calendar/ical/…/basic.ics"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          className="bg-card focus:border-ink h-9 min-w-0 flex-1 rounded-full border-[1.5px] border-transparent px-3 text-[13px] outline-none"
        />
        <button
          type="button"
          onClick={connect}
          disabled={cal.status === "loading"}
          className="bg-ink text-shell h-9 shrink-0 rounded-full px-3 text-[13px] font-semibold disabled:opacity-60"
        >
          {cal.status === "loading" ? "Reading…" : "Connect"}
        </button>
      </div>
      <label className="text-[12px]">
        <span className="font-semibold underline">Or choose an .ics file</span>
        <input
          type="file"
          accept=".ics,text/calendar"
          className="sr-only"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            if (file.size > 5_000_000) return notifyTooBig();
            load({ ics: await file.text() }, "file");
          }}
        />
      </label>
      {cal.status === "error" && <p className="text-danger text-[12px]">{cal.message}</p>}
      {cal.status === "ready" && cal.from === "file" && (
        <p className="text-mute text-[12px]">Read the file: {cal.drafts.length} to log.</p>
      )}
    </div>
  );
}

function notifyTooBig() {
  notify.error("That calendar file is over 5 MB. Export the last month only.");
}

export function EngagementDrafts({ onPick }: { onPick: (values: Record<string, string>) => void }) {
  const ENGAGEMENT_TYPE_LABEL = useVocabulary().labels.engagementType;
  const fmt = useFormat();
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const calendar = useCalendar();

  useEffect(() => {
    let live = true;
    setState({ status: "loading" });
    engagementDraftsAction()
      .then((res) => {
        if (live) setState(res.ok ? { status: "ready", drafts: res.data } : { status: "error" });
      })
      .catch(() => live && setState({ status: "error" }));
    return () => {
      live = false;
    };
  }, [attempt]);

  const calDrafts = calendar.cal.status === "ready" ? calendar.cal.drafts : [];
  const connect = <CalendarConnect calendar={calendar} />;

  if (state.status === "loading") {
    return (
      <div
        className="flex flex-col gap-2"
        aria-busy="true"
        aria-label="Looking through your messages"
      >
        {[0, 1, 2].map((i) => (
          <div key={i} className="bg-soft h-16 animate-pulse rounded-2xl" />
        ))}
        {connect}
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div className="bg-soft flex items-center justify-between gap-3 rounded-2xl px-3.5 py-3 text-[13px]">
        <span>Couldn&apos;t look through your messages.</span>
        <button
          type="button"
          onClick={() => setAttempt((a) => a + 1)}
          className="font-semibold underline"
        >
          Try again
        </button>
      </div>
    );
  }
  const drafts = [...calDrafts, ...state.drafts].sort((a, b) => b.at.localeCompare(a.at));
  if (drafts.length === 0) {
    return (
      <div className="flex flex-col gap-2">
        <p className="bg-soft text-mute rounded-2xl px-3.5 py-3 text-[13px]">
          Nothing to log from the last two weeks of emails, SMS, WhatsApp
          {calendar.link || calendar.cal.status === "ready" ? " and your calendar" : ""}. When a
          customer mentions a meeting, demo, event or tour, or you meet one, it shows up here.
        </p>
        {connect}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <ul
        className="flex flex-col gap-2"
        aria-label="Engagements found in your messages and calendar"
      >
        {drafts.map((d) => (
          <li
            key={d.id}
            className="border-bar2 flex items-start justify-between gap-3 rounded-2xl border border-dashed px-3.5 py-3"
          >
            <div className="min-w-0 text-[13px]">
              <p className="font-semibold">
                <span aria-hidden>✦ </span>
                {ENGAGEMENT_TYPE_LABEL[d.values.type as EngagementType] ?? "Engagement"} ·{" "}
                {d.accountName}
              </p>
              <p className="text-mute truncate">
                {d.origin === "calendar"
                  ? `In your calendar ${fmt.relative(new Date(d.at))}${d.from ? `, with ${d.from}` : ""}: ${d.snippet}`
                  : `${d.from ? `${d.from}, ` : ""}${ENGAGEMENT_TYPE_LABEL[d.channel]} ${fmt.relative(new Date(d.at))}: ${d.snippet}`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onPick(d.values)}
              className="ring-line hover:ring-ink shrink-0 rounded-full px-3 py-1.5 text-[13px] font-semibold ring-1"
            >
              Log
            </button>
          </li>
        ))}
      </ul>
      {connect}
    </div>
  );
}
