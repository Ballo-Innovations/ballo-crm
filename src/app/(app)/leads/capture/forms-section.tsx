"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { ArrowDown, ArrowUp, ExternalLink, Plus, QrCode, Sparkles, X } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { EmptyState, ErrorState } from "@/components/shared/page-states";
import { cn } from "@/lib/utils";

import { FormPanel } from "./form-panel";
import { draftPublicPageAction, savePublicPageAction } from "@/modules/publicpages/actions";
import { slugFromTitle } from "@/modules/publicpages/draft";
import { clock, minuteOf } from "@/modules/publicpages/service";
import {
  DEFAULT_FIELDS,
  FIELD_TYPE_LABEL,
  FIELD_TYPES,
  MAX_FIELDS,
  type FieldType,
  type FormDraft,
  type PageField,
} from "@/modules/publicpages/types";

export type CapturePage = {
  id: string;
  kind: "FORM" | "BOOKING";
  slug: string;
  title: string;
  intro: string | null;
  fields: PageField[];
  consentText: string | null;
  thankYou: string;
  active: boolean;
  minutes: number | null;
  ownerIds: string[];
  weekdays: number[];
  startMinute: number | null;
  endMinute: number | null;
  submissions: number;
  /** The page's QR code as an SVG string, drawn on the server. */
  qrSvg: string;
};
export type FormsView = {
  pages: CapturePage[];
  owners: { id: string; name: string }[];
  bookings: { id: string; when: string; name: string; email: string | null; host: string }[];
  base: string;
};

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const input =
  "bg-soft focus:border-ink focus:bg-card w-full rounded-full border-[1.5px] border-transparent px-4 py-2.5 text-sm outline-none";

/**
 * Lead capture, Forms and QR codes (moved from Settings, E21-12): public forms and booking pages,
 * each at /f/<organisation>/<address> with its own QR code and poster. Answers become leads, with
 * their consent recorded; a form's new leads can be followed up with a campaign Brutus drafts.
 */
export function FormsSection({ view }: { view: FormsView | "error" }) {
  const [editing, setEditing] = useState<CapturePage | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  if (view === "error") {
    return (
      <ErrorState
        title="Forms and booking pages didn't load"
        text="Try again in a moment."
        onRetry={() => window.location.reload()}
      />
    );
  }
  const blank = (kind: "FORM" | "BOOKING"): CapturePage => ({
    id: "",
    kind,
    slug: "",
    title: "",
    intro: null,
    fields: DEFAULT_FIELDS,
    consentText: "Send me news and offers. I can stop them at any time.",
    thankYou:
      kind === "FORM"
        ? "Thanks, we have your answers and will be in touch."
        : "Thanks, you're booked.",
    active: true,
    minutes: kind === "BOOKING" ? 30 : null,
    ownerIds: kind === "BOOKING" && view.owners[0] ? [view.owners[0].id] : [],
    weekdays: kind === "BOOKING" ? [1, 2, 3, 4, 5] : [],
    startMinute: kind === "BOOKING" ? 9 * 60 : null,
    endMinute: kind === "BOOKING" ? 17 * 60 : null,
    submissions: 0,
    qrSvg: "",
  });

  return (
    <div className="flex flex-col gap-4">
      <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Forms and QR codes</h2>
            <p className="text-mute mt-1 max-w-[70ch] text-sm">
              Share a form by its link or QR code. Every answer becomes a lead with their consent
              recorded, and Brutus can draft a follow-up for the people each form brings in.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <AppButton variant="secondary" icon={Plus} onClick={() => setEditing(blank("FORM"))}>
              New form
            </AppButton>
            <AppButton icon={Plus} onClick={() => setEditing(blank("BOOKING"))}>
              New booking page
            </AppButton>
          </div>
        </div>
        {view.pages.length === 0 ? (
          <EmptyState
            title="No forms yet"
            text="Make a form for an event stand, your website or a mailing, and share it by link or QR code."
            actions={null}
          />
        ) : (
          <ul className="divide-line flex flex-col divide-y" data-testid="public-pages">
            {view.pages.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 py-3">
                <button
                  type="button"
                  onClick={() => setShown(p.id)}
                  className="bg-soft grid size-10 shrink-0 place-items-center rounded-full"
                  aria-label={`QR code for ${p.title}`}
                >
                  <QrCode className="size-4" />
                </button>
                {/* On a phone the name and link take the whole first line; the rest wraps below. */}
                <div className="min-w-0 flex-1 basis-[calc(100%-3.25rem)] sm:basis-0">
                  <p className="font-semibold">
                    <button
                      type="button"
                      onClick={() => setShown(p.id)}
                      className="text-left hover:underline"
                    >
                      {p.title}
                    </button>{" "}
                    {p.kind === "BOOKING" && (
                      <span className="bg-soft ml-1 rounded-full px-2 py-0.5 text-xs font-semibold">
                        Booking
                      </span>
                    )}
                  </p>
                  <a
                    href={`${view.base}/${p.slug}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-mute flex max-w-full items-center gap-1 text-xs underline"
                  >
                    <span className="truncate">
                      {view.base}/{p.slug}
                    </span>
                    <ExternalLink className="size-3 shrink-0" />
                  </a>
                </div>
                <span className="text-mute text-xs tabular-nums">
                  {p.submissions} {p.submissions === 1 ? "answer" : "answers"}
                </span>
                <span
                  className={cn(
                    "rounded-full px-2.5 py-0.5 text-xs font-semibold",
                    p.active ? "bg-signal text-signal-fg" : "bg-soft text-mute",
                  )}
                >
                  {p.active ? "Live" : "Paused"}
                </span>
                <AppButton
                  variant="secondary"
                  size="sm"
                  icon={QrCode}
                  onClick={() => setShown(p.id)}
                >
                  QR code
                </AppButton>
                <AppButton variant="secondary" size="sm" onClick={() => setEditing(p)}>
                  Edit
                </AppButton>
              </li>
            ))}
          </ul>
        )}
      </section>
      {view.pages.map((p) => (
        <FormPanel
          key={p.id}
          page={p}
          url={`${view.base}/${p.slug}`}
          open={shown === p.id}
          onClose={() => setShown(null)}
          onEdit={() => {
            setShown(null);
            setEditing(p);
          }}
        />
      ))}
      {editing && (
        <Editor
          key={editing.id || editing.kind}
          page={editing}
          owners={view.owners}
          base={view.base}
          onClose={() => setEditing(null)}
        />
      )}
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <h2 className="text-lg font-semibold">Coming up</h2>
        {view.bookings.length === 0 ? (
          <p className="text-mute mt-2 text-sm">No bookings yet.</p>
        ) : (
          <ul className="mt-3 flex flex-col gap-2" data-testid="bookings">
            {view.bookings.map((b) => (
              <li
                key={b.id}
                className="bg-soft flex flex-wrap justify-between gap-2 rounded-2xl px-4 py-3 text-sm"
              >
                <span className="font-semibold">{b.when}</span>
                <span>
                  {b.name}
                  {b.email ? ` · ${b.email}` : ""}
                </span>
                <span className="text-mute">with {b.host}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Editor({
  page,
  owners,
  base,
  onClose,
}: {
  page: CapturePage;
  owners: { id: string; name: string }[];
  base: string;
  onClose: () => void;
}) {
  const [p, setP] = useState(page);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    box.current?.querySelector<HTMLElement>('input[name="title"]')?.focus({ preventScroll: true });
  }, []);
  const [start, setStart] = useState(clock(page.startMinute ?? 540));
  const [end, setEnd] = useState(clock(page.endMinute ?? 1020));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, startSave] = useTransition();
  const booking = p.kind === "BOOKING";
  const set = (patch: Partial<CapturePage>) => setP((x) => ({ ...x, ...patch }));
  const setField = (i: number, patch: Partial<PageField>) =>
    set({ fields: p.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  const move = (i: number, by: number) => {
    const next = [...p.fields];
    const [f] = next.splice(i, 1);
    next.splice(i + by, 0, f!);
    set({ fields: next });
  };
  const toggle = <T,>(list: T[], v: T) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

  const save = () =>
    startSave(async () => {
      setProblem(null);
      const res = await savePublicPageAction({
        ...p,
        id: p.id || null,
        startMinute: booking ? minuteOf(start) : null,
        endMinute: booking ? minuteOf(end) : null,
      });
      if (!res.ok) {
        // A question's own error ("fields.2.label") is shown under the questions.
        const fields: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.error.fields ?? {})) {
          fields[k.startsWith("fields.") ? "fields" : k] ??= v;
        }
        setErrors(fields);
        return void setProblem(res.error.message);
      }
      notify.success(booking ? "Booking page saved" : "Form saved");
      onClose();
    });

  const err = (k: string) =>
    errors[k] && <span className="text-danger pl-1 text-xs">{errors[k]}</span>;
  return (
    <section
      ref={box}
      className="bg-card rounded-card flex scroll-mt-4 flex-col gap-4 p-4 md:p-[26px]"
      aria-label="Page editor"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">
          {page.id ? "Edit" : "New"} {booking ? "booking page" : "form"}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="hover:bg-soft grid size-9 place-items-center rounded-full"
        >
          <X className="size-4" />
        </button>
      </div>
      {!booking && (
        <BrutusDraft
          onDraft={(d) =>
            set({
              title: d.title,
              intro: d.intro,
              fields: d.fields,
              consentText: d.consentText,
              thankYou: d.thankYou,
              // A saved page keeps its address: its link and QR code may already be printed.
              slug: p.id ? p.slug : p.slug || slugFromTitle(d.title),
            })
          }
        />
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1 text-[13px] font-semibold">
          Title
          <input
            className={input}
            value={p.title}
            onChange={(e) => set({ title: e.target.value })}
            name="title"
          />
          {err("title")}
        </label>
        <label className="flex flex-col gap-1 text-[13px] font-semibold">
          Address
          <span className="flex items-center gap-1">
            <span className="text-mute hidden text-xs font-normal sm:inline">{base}/</span>
            <input
              className={input}
              value={p.slug}
              name="slug"
              placeholder="trial-day"
              onChange={(e) =>
                set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })
              }
            />
          </span>
          {err("slug")}
        </label>
      </div>
      <label className="flex flex-col gap-1 text-[13px] font-semibold">
        Introduction (optional)
        <textarea
          rows={2}
          className={cn(input, "rounded-[22px]")}
          value={p.intro ?? ""}
          onChange={(e) => set({ intro: e.target.value })}
        />
      </label>

      {booking && (
        <fieldset className="bg-soft/60 flex flex-col gap-3 rounded-[22px] p-4">
          <legend className="sr-only">When people can book</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-[13px] font-semibold">
              Length (minutes)
              <input
                className={cn(input, "bg-card")}
                type="number"
                min={10}
                max={240}
                step={5}
                value={p.minutes ?? ""}
                onChange={(e) => set({ minutes: Number(e.target.value) || null })}
              />
              {err("minutes")}
            </label>
            <label className="flex flex-col gap-1 text-[13px] font-semibold">
              From
              <input
                className={cn(input, "bg-card")}
                type="time"
                value={start}
                onChange={(e) => setStart(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-[13px] font-semibold">
              Until
              <input
                className={cn(input, "bg-card")}
                type="time"
                value={end}
                onChange={(e) => setEnd(e.target.value)}
              />
              {err("endMinute")}
            </label>
          </div>
          <div>
            <p className="mb-1.5 text-[13px] font-semibold">Days</p>
            <div className="flex flex-wrap gap-1.5">
              {DAYS.map((d, i) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={p.weekdays.includes(i)}
                  onClick={() => set({ weekdays: toggle(p.weekdays, i) })}
                  className={cn(
                    "rounded-full px-3 py-1.5 text-sm font-semibold",
                    p.weekdays.includes(i) ? "bg-ink text-shell" : "bg-card",
                  )}
                >
                  {d}
                </button>
              ))}
            </div>
            {err("weekdays")}
          </div>
          <div>
            <p className="mb-1.5 text-[13px] font-semibold">
              Who can be booked (shared out evenly)
            </p>
            <div className="flex flex-wrap gap-1.5">
              {owners.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  aria-pressed={p.ownerIds.includes(o.id)}
                  onClick={() => set({ ownerIds: toggle(p.ownerIds, o.id) })}
                  className={cn(
                    "rounded-full px-3 py-1.5 text-sm font-semibold",
                    p.ownerIds.includes(o.id) ? "bg-ink text-shell" : "bg-card",
                  )}
                >
                  {o.name}
                </button>
              ))}
            </div>
            {err("ownerIds")}
          </div>
        </fieldset>
      )}

      <div className="flex flex-col gap-2">
        <p className="text-[13px] font-semibold">Questions</p>
        <p className="text-mute text-xs">
          The keys name, email, phone and company fill the lead&apos;s own fields; every other
          answer is kept in its notes. Keep name, and email or phone.
        </p>
        {p.fields.map((f, i) => (
          <div
            key={i}
            className="bg-soft flex flex-wrap items-center gap-2 rounded-[22px] p-2.5"
            data-testid="question"
          >
            <input
              aria-label="Question"
              className={cn(input, "bg-card min-w-[160px] flex-[2]")}
              value={f.label}
              onChange={(e) => setField(i, { label: e.target.value })}
            />
            <input
              aria-label="Key"
              className={cn(input, "bg-card w-28 flex-1 font-mono text-xs")}
              value={f.key}
              onChange={(e) =>
                setField(i, { key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })
              }
            />
            <select
              aria-label="Answer type"
              className={cn(input, "bg-card w-auto")}
              value={f.type}
              onChange={(e) => setField(i, { type: e.target.value as FieldType })}
            >
              {FIELD_TYPES.map((t) => (
                <option key={t} value={t}>
                  {FIELD_TYPE_LABEL[t]}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1.5 text-xs font-semibold">
              <input
                type="checkbox"
                checked={f.required}
                onChange={(e) => setField(i, { required: e.target.checked })}
              />
              Required
            </label>
            <span className="ml-auto flex">
              <button
                type="button"
                aria-label="Move up"
                disabled={i === 0}
                onClick={() => move(i, -1)}
                className="hover:bg-card grid size-8 place-items-center rounded-full disabled:opacity-30"
              >
                <ArrowUp className="size-4" />
              </button>
              <button
                type="button"
                aria-label="Move down"
                disabled={i === p.fields.length - 1}
                onClick={() => move(i, 1)}
                className="hover:bg-card grid size-8 place-items-center rounded-full disabled:opacity-30"
              >
                <ArrowDown className="size-4" />
              </button>
              <button
                type="button"
                aria-label="Remove question"
                onClick={() => set({ fields: p.fields.filter((_, j) => j !== i) })}
                className="hover:bg-card grid size-8 place-items-center rounded-full"
              >
                <X className="size-4" />
              </button>
            </span>
          </div>
        ))}
        {err("fields")}
        <AppButton
          variant="secondary"
          size="sm"
          className="self-start"
          icon={Plus}
          disabled={p.fields.length >= MAX_FIELDS}
          onClick={() =>
            set({
              fields: [
                ...p.fields,
                {
                  key: `question_${p.fields.length + 1}`,
                  label: "",
                  type: "TEXT",
                  required: false,
                },
              ],
            })
          }
        >
          Add a question
        </AppButton>
      </div>

      <label className="flex flex-col gap-1 text-[13px] font-semibold">
        Consent question (leave blank to ask none)
        <input
          className={input}
          value={p.consentText ?? ""}
          onChange={(e) => set({ consentText: e.target.value })}
        />
      </label>
      <label className="flex flex-col gap-1 text-[13px] font-semibold">
        Thank-you text
        <textarea
          rows={2}
          className={cn(input, "rounded-[22px]")}
          value={p.thankYou}
          onChange={(e) => set({ thankYou: e.target.value })}
        />
        {err("thankYou")}
      </label>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input
          type="checkbox"
          checked={p.active}
          onChange={(e) => set({ active: e.target.checked })}
        />
        Page is on (people can open it)
      </label>
      {problem && (
        <p role="alert" className="text-danger text-sm">
          {problem}
        </p>
      )}
      <div className="flex gap-2">
        <AppButton onClick={save} loading={saving} disabled={saving}>
          Save
        </AppButton>
        <AppButton variant="secondary" onClick={onClose}>
          Cancel
        </AppButton>
      </div>
    </section>
  );
}

/**
 * The admin says what the form is for and Brutus drafts the title, questions and texts into the
 * editor. Nothing is saved until Save; on a plan without Brutus, or when it is unavailable, the
 * closest template fills the editor instead.
 */
function BrutusDraft({ onDraft }: { onDraft: (draft: FormDraft) => void }) {
  const id = useId();
  const [purpose, setPurpose] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, start] = useTransition();

  const ask = () =>
    start(async () => {
      const res = await draftPublicPageAction({ purpose });
      if (!res.ok) return void setError(res.error.fields?.purpose ?? res.error.message);
      setError(undefined);
      onDraft(res.data.draft);
      if (res.data.source === "ai")
        notify.success("Brutus drafted your form. Check it, then save.");
      else notify.info("Brutus isn't available, so we started from the closest template.");
    });

  return (
    <div className="bg-soft/60 flex flex-col gap-2 rounded-[22px] p-4">
      <label htmlFor={id} className="flex items-center gap-1.5 text-[13px] font-semibold">
        <Sparkles className="size-4" aria-hidden />
        Draft with Brutus (optional)
      </label>
      <p className="text-mute text-xs">
        Say what the form is for. Brutus fills in the title, questions and thank-you text below, and
        you check them before saving.
      </p>
      <textarea
        id={id}
        rows={2}
        maxLength={600}
        value={purpose}
        onChange={(e) => setPurpose(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !busy) ask();
        }}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        placeholder="For example: Our stand at the Mining Indaba. Capture visitors who want colocation pricing and how many racks they need."
        className={cn(input, "bg-card aria-invalid:border-danger rounded-[22px]")}
      />
      {error && (
        <p id={`${id}-err`} className="text-danger text-xs">
          {error}
        </p>
      )}
      <AppButton
        type="button"
        size="sm"
        variant="secondary"
        className="self-start"
        loading={busy}
        disabled={busy}
        onClick={ask}
      >
        {busy ? "Brutus is drafting" : "Draft the form"}
      </AppButton>
    </div>
  );
}
