"use client";

// The installed app's offline screen (E21-19). It is the same page for everyone and holds no
// data of its own: everything shown comes from the copy kept on this device while signed in,
// and everything done here waits in the device's queue until there is a signal.

import { useCallback, useEffect, useState } from "react";
import { CalendarCheck, Check, ChevronDown, Phone, Wifi, WifiOff } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { CompassMark } from "@/components/shared/compass-mark";
import { cn } from "@/lib/utils";
import { keepBoth, markAttended, queueCounts, type QueueEntry } from "@/modules/offline/service";
import {
  OFFLINE_ENGAGEMENT_TYPES,
  type OfflineRecord,
  type OfflineSnapshot,
  type QueuedItem,
} from "@/modules/offline/types";

import { read, write } from "./store";
import { OFFLINE_CHANGED, addToQueue, newClientId, replaceQueue, sendQueue } from "./sync";

const TYPE_LABEL: Record<(typeof OFFLINE_ENGAGEMENT_TYPES)[number], string> = {
  MEETING: "Meeting",
  DEMO: "Demo",
  DC_TOUR: "Site visit",
  EVENT: "Event",
};

const TABS = ["today", "records", "events", "queue"] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL: Record<Tab, string> = {
  today: "Today",
  records: "Records",
  events: "Events",
  queue: "To send",
};

const FIELD =
  "bg-soft focus-visible:ring-ink h-11 w-full rounded-2xl px-3.5 text-[15px] outline-none focus-visible:ring-2";
const LABEL = "text-mute mb-1 block text-xs font-semibold";

function useOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

export function OfflineApp() {
  const online = useOnline();
  const [loaded, setLoaded] = useState(false);
  const [snapshot, setSnapshot] = useState<OfflineSnapshot | null>(null);
  const [queue, setQueue] = useState<QueueEntry[]>([]);
  const [tab, setTab] = useState<Tab>("today");
  const [notice, setNotice] = useState<{ text: string; signIn?: boolean } | null>(null);
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    const [s, q] = await Promise.all([read("snapshot"), read("queue")]);
    setSnapshot(s);
    setQueue(q ?? []);
    setLoaded(true);
  }, []);

  useEffect(() => {
    void load();
    const onChanged = () => void load();
    window.addEventListener(OFFLINE_CHANGED, onChanged);
    return () => window.removeEventListener(OFFLINE_CHANGED, onChanged);
  }, [load]);

  const send = useCallback(async () => {
    setSending(true);
    const outcome = await sendQueue().catch(() => ({ kind: "unreachable" }) as const);
    setSending(false);
    if (outcome.kind === "sent") {
      const done = outcome.results.filter((r) => r.status === "SYNCED");
      const stuck = outcome.results.length - done.length;
      const said = done.flatMap((r) => (r.message ? [r.message] : []));
      setNotice({
        text: [
          done.length ? `${done.length} sent.` : "",
          ...said,
          stuck ? `${stuck} ${stuck === 1 ? "needs" : "need"} a look below.` : "",
        ]
          .filter(Boolean)
          .join(" "),
      });
      if (stuck) setTab("queue");
    } else if (outcome.kind === "signed-out") {
      setNotice({ text: "Sign in to send what you saved.", signIn: true });
    } else if (outcome.kind === "refused") {
      setNotice({ text: outcome.message, signIn: true });
    } else if (outcome.kind === "unreachable") {
      setNotice({ text: "Still no connection to BalloCRM. Everything is kept here." });
    }
    await load();
  }, [load]);

  // Back in range: send what is waiting without being asked.
  const waiting = queueCounts(queue).waiting;
  useEffect(() => {
    if (loaded && online && waiting > 0) void send();
    // Only when the connection or the first load changes, not after every item.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, online]);

  async function enqueue(item: QueuedItem, label: string) {
    const kept = await addToQueue({ item, label, state: "PENDING", message: null });
    if (!kept) {
      setNotice({ text: "This device could not keep that. Write it down and add it later." });
      return false;
    }
    setNotice({
      text: online ? "Saved. Sending now." : "Saved here. It is sent when you are back online.",
    });
    if (online) void send();
    return true;
  }

  async function checkIn(eventId: string, contactId: string, name: string, title: string) {
    if (!snapshot) return;
    const ok = await enqueue(
      {
        kind: "CHECK_IN",
        clientId: newClientId(),
        queuedAt: new Date().toISOString(),
        payload: { eventId, contactId },
      },
      `Check-in: ${name} at ${title}`,
    );
    if (!ok) return;
    const next = { ...snapshot, events: markAttended(snapshot.events, eventId, contactId) };
    await write("snapshot", next);
    setSnapshot(next);
  }

  if (!loaded) {
    return (
      <Frame online={online}>
        <p role="status" className="text-mute py-16 text-center text-sm">
          Opening what is kept on this device
        </p>
      </Frame>
    );
  }

  if (!snapshot) {
    return (
      <Frame online={online}>
        <div className="bg-card rounded-card flex flex-col items-center gap-3 p-8 text-center">
          <h1 className="text-xl font-semibold">Nothing is kept on this device yet</h1>
          <p className="text-mute max-w-[360px] text-sm leading-normal">
            Open BalloCRM once while you have a connection. Your tasks for today, your briefing and
            the records you open are then kept here for when there is no signal.
          </p>
          <a
            href="/dashboard"
            className="bg-ink text-shell inline-flex h-11 items-center rounded-full px-5 text-sm font-semibold"
          >
            Open BalloCRM
          </a>
        </div>
      </Frame>
    );
  }

  const counts = queueCounts(queue);
  return (
    <Frame online={online} snapshot={snapshot}>
      {notice && (
        <div
          role="status"
          className="bg-card flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-3 text-sm"
        >
          <span>{notice.text}</span>
          {notice.signIn && (
            <a href="/login?callbackUrl=%2Foffline" className="font-semibold underline">
              Sign in
            </a>
          )}
        </div>
      )}

      <nav aria-label="Offline copy" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            aria-current={tab === t ? "page" : undefined}
            className={cn(
              "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-colors",
              tab === t ? "bg-ink text-shell" : "bg-card",
            )}
          >
            {TAB_LABEL[t]}
            {t === "queue" && queue.length > 0 && (
              <span
                className={cn(
                  "grid h-5 min-w-5 place-items-center rounded-full px-1 text-xs tabular-nums",
                  tab === t ? "bg-shell text-ink" : "bg-ink text-shell",
                )}
              >
                {queue.length}
              </span>
            )}
          </button>
        ))}
      </nav>

      {tab === "today" && <Today snapshot={snapshot} />}
      {tab === "records" && <Records snapshot={snapshot} onQueue={enqueue} />}
      {tab === "events" && <Events snapshot={snapshot} onCheckIn={checkIn} />}
      {tab === "queue" && (
        <Queue
          queue={queue}
          online={online}
          sending={sending}
          counts={counts}
          onSend={send}
          onChange={async (next) => {
            await replaceQueue(next);
            setQueue(next);
          }}
        />
      )}
    </Frame>
  );
}

function Frame({
  online,
  snapshot,
  children,
}: {
  online: boolean;
  snapshot?: OfflineSnapshot;
  children: React.ReactNode;
}) {
  const Signal = online ? Wifi : WifiOff;
  return (
    <main className="bg-main text-ink min-h-dvh px-3 py-4">
      <div className="mx-auto flex w-full max-w-[560px] flex-col gap-4">
        <header className="flex items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center">
            <CompassMark />
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-lg font-bold">
              {snapshot?.identity.organisationName || "BalloCRM"}
            </p>
            <p className="text-mute truncate text-xs">
              {snapshot
                ? `${snapshot.identity.userName} · kept ${snapshot.takenAtLabel}`
                : "Offline copy"}
            </p>
          </div>
          <span
            role="status"
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold",
              online ? "bg-card" : "bg-ink text-shell",
            )}
          >
            <Signal aria-hidden className="size-3.5" />
            {online ? "Online" : "Offline"}
          </span>
        </header>
        {online && snapshot && (
          <a href="/dashboard" className="bg-card rounded-2xl px-4 py-3 text-sm font-semibold">
            You are online: open the full app
          </a>
        )}
        {children}
      </div>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="bg-card rounded-card p-4">
      <h2 className="mb-3 text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => (
  <p className="text-mute text-sm leading-normal">{children}</p>
);

function Today({ snapshot }: { snapshot: OfflineSnapshot }) {
  const { briefing, tasks } = snapshot;
  return (
    <>
      <Section title="Briefing">
        {briefing.items.length === 0 && briefing.changes.length === 0 ? (
          <Empty>Nothing was flagged for you when this copy was taken.</Empty>
        ) : (
          <ul className="flex flex-col gap-2">
            {briefing.changes.map((c) => (
              <li key={c} className="text-sm">
                {c}
              </li>
            ))}
            {briefing.items.map((i) => (
              <li key={i.key} className="bg-soft rounded-2xl px-3.5 py-3">
                <p className="text-sm font-semibold">{i.name}</p>
                <p className="text-mute text-xs">
                  {[i.detail, i.reason].filter(Boolean).join(" · ")}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Tasks for today">
        {tasks.length === 0 ? (
          <Empty>No tasks were due today when this copy was taken.</Empty>
        ) : (
          <ul className="flex flex-col gap-2">
            {tasks.map((t) => (
              <li key={t.id} className="bg-soft flex items-start gap-3 rounded-2xl px-3.5 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{t.title}</span>
                  <span className="text-mute block truncate text-xs">{t.about}</span>
                </span>
                <span
                  className={cn(
                    "shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold",
                    t.overdue ? "bg-danger/10 text-danger" : "bg-card",
                  )}
                >
                  {t.overdue ? `Overdue, ${t.due}` : t.due}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

type OnQueue = (item: QueuedItem, label: string) => Promise<boolean>;

function Records({ snapshot, onQueue }: { snapshot: OfflineSnapshot; onQueue: OnQueue }) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  if (snapshot.records.length === 0) {
    return (
      <Section title="Recently opened">
        <Empty>
          Records you open while online are kept here, the last twelve of them. None have been
          opened on this device yet.
        </Empty>
      </Section>
    );
  }
  return (
    <Section title="Recently opened">
      <ul className="flex flex-col gap-2">
        {snapshot.records.map((r) => {
          const key = `${r.ref.type}:${r.ref.id}`;
          const open = openKey === key;
          return (
            <li key={key} className="bg-soft rounded-2xl">
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpenKey(open ? null : key)}
                className="flex w-full items-center gap-3 px-3.5 py-3 text-left"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{r.title}</span>
                  <span className="text-mute block truncate text-xs">{r.subtitle}</span>
                </span>
                <ChevronDown
                  aria-hidden
                  className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")}
                />
              </button>
              {open && (
                <RecordBody
                  record={r}
                  today={snapshot.today}
                  canLog={snapshot.canLog}
                  onQueue={onQueue}
                />
              )}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function RecordBody({
  record,
  today,
  canLog,
  onQueue,
}: {
  record: OfflineRecord;
  today: string;
  canLog: boolean;
  onQueue: OnQueue;
}) {
  const [form, setForm] = useState<"log" | "note" | null>(null);
  return (
    <div className="flex flex-col gap-3 px-3.5 pb-3.5">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        {record.facts.map((f) => (
          <div key={f.label} className="contents">
            <dt className="text-mute">{f.label}</dt>
            <dd className="min-w-0 break-words">{f.value}</dd>
          </div>
        ))}
      </dl>
      {record.people.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {record.people.map((p) => (
            <li key={p.id} className="bg-card flex items-center gap-2 rounded-xl px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              {p.phone && (
                <a
                  href={`tel:${p.phone}`}
                  aria-label={`Call ${p.name}`}
                  className="bg-soft inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold"
                >
                  <Phone aria-hidden className="size-3.5" />
                  {p.phone}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
      {record.notes && (
        <p className="bg-card rounded-xl px-3 py-2 text-sm whitespace-pre-wrap">{record.notes}</p>
      )}
      {canLog ? (
        form === null ? (
          <div className="flex flex-wrap gap-2">
            {record.accountId && (
              <AppButton size="sm" onClick={() => setForm("log")}>
                Log engagement
              </AppButton>
            )}
            <AppButton size="sm" variant="secondary" onClick={() => setForm("note")}>
              Add a note
            </AppButton>
          </div>
        ) : form === "log" ? (
          <LogForm record={record} today={today} onQueue={onQueue} onDone={() => setForm(null)} />
        ) : (
          <NoteForm record={record} onQueue={onQueue} onDone={() => setForm(null)} />
        )
      ) : (
        <Empty>Your role reads records but does not log on them.</Empty>
      )}
    </div>
  );
}

function LogForm({
  record,
  today,
  onQueue,
  onDone,
}: {
  record: OfflineRecord;
  today: string;
  onQueue: OnQueue;
  onDone: () => void;
}) {
  const [type, setType] = useState<(typeof OFFLINE_ENGAGEMENT_TYPES)[number]>("MEETING");
  const [title, setTitle] = useState("");
  const [contactId, setContactId] = useState("");
  const [date, setDate] = useState(today);
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const id = `log-${record.ref.id}`;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return setError("Say what happened in a few words.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) {
      return setError("Pick a date up to today: log what already happened.");
    }
    if (!record.accountId) return;
    const ok = await onQueue(
      {
        kind: "ENGAGEMENT",
        clientId: newClientId(),
        queuedAt: new Date().toISOString(),
        payload: {
          accountId: record.accountId,
          contactId: contactId || null,
          type,
          title: title.trim(),
          date,
          body: body.trim(),
        },
      },
      `${TYPE_LABEL[type]}: ${title.trim()} (${record.title})`,
    );
    if (ok) onDone();
  }

  return (
    <form onSubmit={submit} noValidate className="bg-card flex flex-col gap-3 rounded-2xl p-3">
      <div>
        <label htmlFor={`${id}-type`} className={LABEL}>
          What happened
        </label>
        <select
          id={`${id}-type`}
          value={type}
          onChange={(e) => setType(e.target.value as typeof type)}
          className={FIELD}
        >
          {OFFLINE_ENGAGEMENT_TYPES.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABEL[t]}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={`${id}-title`} className={LABEL}>
          In a few words
        </label>
        <input
          id={`${id}-title`}
          value={title}
          maxLength={120}
          onChange={(e) => setTitle(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className={FIELD}
        />
      </div>
      {record.people.length > 0 && (
        <div>
          <label htmlFor={`${id}-who`} className={LABEL}>
            Who it was with (optional)
          </label>
          <select
            id={`${id}-who`}
            value={contactId}
            onChange={(e) => setContactId(e.target.value)}
            className={FIELD}
          >
            <option value="">Nobody in particular</option>
            {record.people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <div>
        <label htmlFor={`${id}-date`} className={LABEL}>
          Date
        </label>
        <input
          id={`${id}-date`}
          type="date"
          value={date}
          max={today}
          onChange={(e) => setDate(e.target.value)}
          className={FIELD}
        />
      </div>
      <div>
        <label htmlFor={`${id}-body`} className={LABEL}>
          Notes (optional)
        </label>
        <textarea
          id={`${id}-body`}
          value={body}
          maxLength={2000}
          rows={3}
          onChange={(e) => setBody(e.target.value)}
          className={cn(FIELD, "h-auto py-2.5")}
        />
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <AppButton type="submit" size="sm">
          Save
        </AppButton>
        <AppButton size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </AppButton>
      </div>
    </form>
  );
}

function NoteForm({
  record,
  onQueue,
  onDone,
}: {
  record: OfflineRecord;
  onQueue: OnQueue;
  onDone: () => void;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const id = `note-${record.ref.id}`;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return setError("Write the note.");
    const ok = await onQueue(
      {
        kind: "NOTE",
        clientId: newClientId(),
        queuedAt: new Date().toISOString(),
        payload: { subject: record.ref, text: text.trim(), base: record.notes },
      },
      `Note on ${record.title}`,
    );
    if (ok) onDone();
  }

  return (
    <form onSubmit={submit} noValidate className="bg-card flex flex-col gap-3 rounded-2xl p-3">
      <div>
        <label htmlFor={id} className={LABEL}>
          Note
        </label>
        <textarea
          id={id}
          value={text}
          maxLength={1800}
          rows={4}
          onChange={(e) => setText(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className={cn(FIELD, "h-auto py-2.5")}
        />
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <AppButton type="submit" size="sm">
          Save
        </AppButton>
        <AppButton size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </AppButton>
      </div>
    </form>
  );
}

function Events({
  snapshot,
  onCheckIn,
}: {
  snapshot: OfflineSnapshot;
  onCheckIn: (eventId: string, contactId: string, name: string, title: string) => Promise<void>;
}) {
  if (snapshot.events.length === 0) {
    return (
      <Section title="Events">
        <Empty>No event was on today or tomorrow when this copy was taken.</Empty>
      </Section>
    );
  }
  return (
    <>
      {snapshot.events.map((e) => (
        <Section key={e.id} title={e.title}>
          <p className="text-mute -mt-2 mb-3 flex items-center gap-1.5 text-xs">
            <CalendarCheck aria-hidden className="size-3.5" />
            {[e.when, e.place].filter(Boolean).join(" · ")}
          </p>
          {e.attendees.length === 0 ? (
            <Empty>Nobody is on the list yet. People are added to the list in the full app.</Empty>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {e.attendees.map((a) => (
                <li
                  key={a.contactId}
                  className="bg-soft flex min-h-12 items-center gap-2 rounded-2xl px-3.5 py-2 text-sm"
                >
                  <span className="min-w-0 flex-1 truncate">{a.name}</span>
                  {a.attended ? (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold">
                      <Check aria-hidden className="size-3.5" />
                      Checked in
                    </span>
                  ) : snapshot.canLog ? (
                    <AppButton
                      size="sm"
                      aria-label={`Check in ${a.name}`}
                      onClick={() => void onCheckIn(e.id, a.contactId, a.name, e.title)}
                    >
                      Check in
                    </AppButton>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Section>
      ))}
    </>
  );
}

const STATE_LABEL: Record<QueueEntry["state"], string> = {
  PENDING: "Waiting to send",
  CONFLICT: "Changed while you were offline",
  REJECTED: "Could not be saved",
};

function Queue({
  queue,
  online,
  sending,
  counts,
  onSend,
  onChange,
}: {
  queue: QueueEntry[];
  online: boolean;
  sending: boolean;
  counts: { waiting: number; attention: number };
  onSend: () => Promise<void>;
  onChange: (next: QueueEntry[]) => Promise<void>;
}) {
  if (queue.length === 0) {
    return (
      <Section title="To send">
        <Empty>
          Nothing is waiting. What you log, note or check in here with no signal is listed until it
          has been sent.
        </Empty>
      </Section>
    );
  }
  const without = (entry: QueueEntry) => queue.filter((e) => e !== entry);
  return (
    <Section title="To send">
      <ul className="flex flex-col gap-2">
        {queue.map((entry) => (
          <li key={entry.item.clientId} className="bg-soft rounded-2xl px-3.5 py-3">
            <p className="text-sm font-semibold break-words">{entry.label}</p>
            <p className={cn("text-xs", entry.state === "PENDING" ? "text-mute" : "text-danger")}>
              {STATE_LABEL[entry.state]}
              {entry.message ? `: ${entry.message}` : ""}
            </p>
            {entry.state === "CONFLICT" && entry.item.kind === "NOTE" && entry.current != null && (
              <div className="mt-2 flex flex-col gap-2 text-sm">
                <div>
                  <p className={LABEL}>The notes now</p>
                  <p className="bg-card rounded-xl px-3 py-2 whitespace-pre-wrap">
                    {entry.current || "Empty"}
                  </p>
                </div>
                <div>
                  <p className={LABEL}>Your note</p>
                  <p className="bg-card rounded-xl px-3 py-2 whitespace-pre-wrap">
                    {entry.item.payload.text}
                  </p>
                </div>
              </div>
            )}
            {entry.state !== "PENDING" && (
              <div className="mt-2.5 flex flex-wrap gap-2">
                {entry.state === "CONFLICT" &&
                  entry.item.kind === "NOTE" &&
                  entry.current != null && (
                    <AppButton
                      size="sm"
                      onClick={() =>
                        void onChange(
                          queue.map((e) => (e === entry ? keepBoth(entry, newClientId()) : e)),
                        ).then(() => (online ? onSend() : undefined))
                      }
                    >
                      Keep both
                    </AppButton>
                  )}
                <AppButton
                  size="sm"
                  variant="destructive"
                  onClick={() => void onChange(without(entry))}
                >
                  Discard
                </AppButton>
              </div>
            )}
          </li>
        ))}
      </ul>
      {counts.waiting > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <AppButton onClick={() => void onSend()} disabled={!online} loading={sending}>
            Send now
          </AppButton>
          {!online && (
            <span className="text-mute text-xs">Sent by itself when you are back online.</span>
          )}
        </div>
      )}
    </Section>
  );
}
