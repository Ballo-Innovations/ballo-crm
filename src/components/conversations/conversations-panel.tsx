"use client";

import { useCallback, useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CommitteeRole } from "@prisma/client";
import { ChevronDown, ChevronRight, Mic, Quote } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { useFormat } from "@/components/shared/organisation-locale";
import { GhostRows } from "@/components/shared/page-states";
import { cn } from "@/lib/utils";
import {
  confirmSummaryAction,
  getConversationAction,
  listConversationsAction,
} from "@/modules/conversations/actions";
import {
  CONSENT_NEEDED,
  RECORDING_ACCEPT,
  checkRecording,
  stampLabel,
  type Segment,
} from "@/modules/conversations/service";
import type {
  ConversationDetail,
  ConversationRow,
  ConversationsView,
  SavedConversation,
} from "@/modules/conversations/types";

const FIELD =
  "border-line bg-card w-full rounded-xl border px-3 py-2 text-sm outline-none focus:border-ink";
const CHIP = "bg-soft text-mute rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap";

const ROLE_LABEL: Record<CommitteeRole, string> = {
  ECONOMIC_BUYER: "Economic buyer",
  CHAMPION: "Champion",
  TECHNICAL_BUYER: "Technical buyer",
  PROCUREMENT: "Procurement",
  USER: "User",
  INFLUENCER: "Influencer",
  BLOCKER: "Blocker",
};

type Target = { type: "account" | "opportunity"; id: string };
type State =
  { status: "loading" } | { status: "error" } | { status: "ready"; data: ConversationsView };

type UploadReply = {
  data?: SavedConversation;
  error?: { message?: string; fields?: Record<string, string> };
};

/** Sends a call or meeting to /recordings/upload: a recording, pasted notes, or both. */
async function send(body: FormData): Promise<UploadReply> {
  const res = await fetch("/recordings/upload", { method: "POST", body }).catch(() => null);
  const json = (await res?.json().catch(() => null)) as UploadReply | null;
  if (res?.ok && json?.data) return json;
  return {
    error: json?.error ?? { message: "That didn't save. Check your connection and try again." },
  };
}

const savedMessage = (s: SavedConversation) =>
  s.summary
    ? "Saved. Check the summary before anything is created."
    : s.transcript
      ? "Saved with its transcript. Brutus couldn't write a summary just now."
      : "Recording saved. Paste what was said to get a summary.";

/**
 * Calls and meetings (E16-05), on the deal and account drawers: keep a recording or pasted
 * notes, read the transcript and Brutus's summary with the passage behind every line, and
 * confirm the suggested tasks and committee members. Nothing is created until the rep confirms.
 */
export function ConversationsPanel({ type, id }: Target) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const latest = useRef(0);
  const headingId = useId();

  const load = useCallback(async () => {
    const turn = ++latest.current;
    const res = await listConversationsAction({ type, id }).catch(() => null);
    if (turn !== latest.current) return;
    if (res?.ok) setState({ status: "ready", data: res.data });
    else setState((s) => (s.status === "ready" ? s : { status: "error" }));
  }, [type, id]);

  useEffect(() => {
    setState({ status: "loading" });
    void load();
  }, [load]);

  const view = state.status === "ready" ? state.data : null;

  return (
    <section
      aria-labelledby={headingId}
      data-testid="conversations"
      className="flex flex-col gap-2"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 id={headingId} className="text-[15px] font-semibold">
          Calls and meetings
        </h3>
        {view?.canAdd && !adding && (
          <AppButton size="sm" variant="tertiary" icon={Mic} onClick={() => setAdding(true)}>
            Add a recording or notes
          </AppButton>
        )}
      </div>

      {adding && view && (
        <AddForm
          target={{ type, id }}
          recordingOn={view.recordingOn}
          retentionDays={view.retentionDays}
          onCancel={() => setAdding(false)}
          onSaved={(saved) => {
            setAdding(false);
            setOpenId(saved.eventId);
            void load();
          }}
        />
      )}

      {state.status === "loading" && <GhostRows count={1} />}
      {state.status === "error" && (
        <div className="bg-soft flex items-center justify-between gap-2 rounded-2xl px-3 py-2 text-sm">
          <span>Calls and meetings didn&apos;t load.</span>
          <AppButton variant="ghost" size="sm" onClick={() => void load()}>
            Try again
          </AppButton>
        </div>
      )}
      {view &&
        (view.rows.length === 0 ? (
          !adding && (
            <p className="text-mute text-sm">
              {view.canAdd
                ? "No calls or meetings yet. Add a recording or your notes and Brutus writes the summary."
                : "No calls or meetings yet."}
            </p>
          )
        ) : (
          <ul className="flex flex-col gap-1.5">
            {view.rows.map((row) => (
              <li key={row.eventId} className="border-line rounded-2xl border">
                <RowButton
                  row={row}
                  open={openId === row.eventId}
                  onToggle={() => setOpenId((o) => (o === row.eventId ? null : row.eventId))}
                />
                {openId === row.eventId && (
                  <Detail
                    target={{ type, id }}
                    eventId={row.eventId}
                    recordingOn={view.recordingOn}
                    onChanged={() => void load()}
                  />
                )}
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
}

function RowButton({
  row,
  open,
  onToggle,
}: {
  row: ConversationRow;
  open: boolean;
  onToggle: () => void;
}) {
  const fmt = useFormat();
  const Icon = open ? ChevronDown : ChevronRight;
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="hover:bg-soft flex w-full items-center gap-2 rounded-2xl px-3 py-2.5 text-left"
    >
      <Icon aria-hidden className="text-mute size-4 shrink-0" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{row.title}</span>
        <span className="text-mute text-xs">
          {row.kind === "CALL" ? "Call" : "Meeting"}, {fmt.date(row.occurredAt)}
        </span>
      </span>
      <span className="flex shrink-0 flex-wrap justify-end gap-1">
        {row.hasRecording && <span className={CHIP}>Recording</span>}
        {row.summary === "draft" && (
          <span className={cn(CHIP, "bg-ink text-white")}>Summary to check</span>
        )}
        {row.summary === "confirmed" && <span className={CHIP}>Confirmed</span>}
        {row.summary === "none" && row.hasTranscript && <span className={CHIP}>Transcript</span>}
      </span>
    </button>
  );
}

function AddForm({
  target,
  recordingOn,
  retentionDays,
  onCancel,
  onSaved,
}: {
  target: Target;
  recordingOn: boolean;
  retentionDays: number;
  onCancel: () => void;
  onSaved: (saved: SavedConversation) => void;
}) {
  const router = useRouter();
  const [kind, setKind] = useState<"CALL" | "MEETING">("CALL");
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const formId = useId();

  const save = () => {
    if (file && !consent) return setProblem(CONSENT_NEEDED);
    if (!file && notes.trim().length < 20) {
      return setProblem(
        recordingOn
          ? "Add a recording, or paste what was said (a few sentences at least)."
          : "Paste what was said (a few sentences at least).",
      );
    }
    start(async () => {
      setProblem(null);
      const body = new FormData();
      body.set("type", target.type);
      body.set("id", target.id);
      body.set("kind", kind);
      body.set("title", title);
      body.set("notes", notes);
      body.set("consent", String(consent));
      if (file) body.set("file", file);
      const res = await send(body);
      if (!res.data) {
        const fields = res.error?.fields;
        return void setProblem(
          fields?.file ?? fields?.consent ?? fields?.notes ?? res.error?.message ?? "Try again.",
        );
      }
      notify.success(savedMessage(res.data));
      router.refresh();
      onSaved(res.data);
    });
  };

  return (
    <div
      className="border-line flex flex-col gap-3 rounded-2xl border p-4"
      data-testid="add-conversation"
    >
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-mute text-xs">What it was</span>
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as "CALL" | "MEETING")}
            className={FIELD}
          >
            <option value="CALL">Call</option>
            <option value="MEETING">Meeting</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-mute text-xs">Title</span>
          <input
            value={title}
            maxLength={120}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={kind === "CALL" ? "Call" : "Meeting"}
            className={FIELD}
          />
        </label>
      </div>

      {recordingOn ? (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-sm" htmlFor={`${formId}-file`}>
            <span className="text-mute text-xs">
              Recording (MP3, M4A, WAV, OGG or WebM, up to 10 MB)
            </span>
            <input
              id={`${formId}-file`}
              type="file"
              accept={RECORDING_ACCEPT}
              className="text-sm"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                setProblem(null);
                if (f) {
                  const check = checkRecording({ name: f.name, size: f.size });
                  if (!check.ok) {
                    e.target.value = "";
                    setFile(null);
                    return setProblem(check.reason);
                  }
                }
                setFile(f);
              }}
            />
          </label>
          {file && (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                className="mt-0.5 size-4 shrink-0"
              />
              <span>
                The other person was told this conversation was being recorded. The recording is
                kept for {retentionDays} days and then removed.
              </span>
            </label>
          )}
        </div>
      ) : (
        <p className="text-mute text-xs">
          Recording is switched off for this organisation, so paste your notes. An admin can turn
          recording on in Settings, Data protection.
        </p>
      )}

      <label className="flex flex-col gap-1 text-sm">
        <span className="text-mute text-xs">
          {recordingOn
            ? "Notes or a transcript (optional with a recording)"
            : "Notes or a transcript"}
        </span>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={5}
          maxLength={20000}
          className={FIELD}
          placeholder={"Ruth: We need the line before March.\nMe: I will send the quote on Friday."}
        />
      </label>

      <div className="flex flex-wrap gap-2">
        <AppButton variant="hero" onClick={save} loading={busy}>
          Save and summarise
        </AppButton>
        <AppButton variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </AppButton>
      </div>
      {problem && (
        <p role="alert" className="text-danger text-sm">
          {problem}
        </p>
      )}
    </div>
  );
}

type DetailState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: ConversationDetail };

function Detail({
  target,
  eventId,
  recordingOn,
  onChanged,
}: {
  target: Target;
  eventId: string;
  recordingOn: boolean;
  onChanged: () => void;
}) {
  const fmt = useFormat();
  const [state, setState] = useState<DetailState>({ status: "loading" });

  const load = useCallback(async () => {
    const res = await getConversationAction(eventId).catch(() => null);
    if (res?.ok) setState({ status: "ready", data: res.data });
    else {
      setState({
        status: "error",
        message: res && !res.ok ? res.error.message : "This conversation didn't load.",
      });
    }
  }, [eventId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (state.status === "loading") {
    return (
      <div className="px-3 pb-3">
        <GhostRows count={1} />
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div className="flex items-center justify-between gap-2 px-3 pb-3 text-sm">
        <span>{state.message}</span>
        <AppButton variant="ghost" size="sm" onClick={() => void load()}>
          Try again
        </AppButton>
      </div>
    );
  }
  const c = state.data;
  const segments = c.transcript?.segments ?? [];
  const changed = () => {
    void load();
    onChanged();
  };

  return (
    <div className="border-line flex flex-col gap-4 border-t px-3 py-3">
      {c.recording && (
        <div className="flex flex-col gap-1">
          <audio
            controls
            preload="none"
            src={`/recordings/${c.eventId}`}
            className="w-full"
            aria-label={`Recording of ${c.title}`}
          />
          {c.recording.expiresAt && (
            <p className="text-mute text-xs">
              Kept until {fmt.date(c.recording.expiresAt)}, then removed.
            </p>
          )}
        </div>
      )}

      {!c.transcript && c.canEdit && (
        <AddNotes
          target={target}
          eventId={c.eventId}
          canRecord={recordingOn && !c.recording}
          onSaved={changed}
        />
      )}
      {!c.transcript && !c.canEdit && (
        <p className="text-mute text-sm">There is no transcript for this conversation yet.</p>
      )}

      {c.transcript && !c.summary && (
        <p className="bg-soft rounded-xl px-3 py-2 text-sm">
          Brutus couldn&apos;t write a summary it could back with the transcript, so here is the
          transcript on its own.
        </p>
      )}

      {c.summary && <Summary detail={c} segments={segments} onConfirmed={changed} />}

      {c.transcript && (
        <details className="group" open={!c.summary}>
          <summary className="cursor-pointer text-sm font-semibold">
            Transcript ({segments.length} {segments.length === 1 ? "passage" : "passages"},{" "}
            {c.transcript.source === "RECORDING" ? "from the recording" : "from pasted notes"})
          </summary>
          <ol className="mt-2 flex flex-col gap-1.5">
            {segments.map((s, i) => (
              <li key={i} className="text-sm">
                <Passage segment={s} index={i} />
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}

function Passage({ segment, index }: { segment: Segment; index: number }) {
  const stamp = stampLabel(segment.at);
  return (
    <span>
      <span className="text-mute text-xs">
        {index + 1}
        {stamp ? `, ${stamp}` : ""}
        {segment.speaker ? `, ${segment.speaker}` : ""}:{" "}
      </span>
      {segment.text}
    </span>
  );
}

/** A summary line with the passage it came from behind a button. */
function SourcedLine({
  text,
  segment,
  segments,
}: {
  text: string;
  segment: number;
  segments: Segment[];
}) {
  const [open, setOpen] = useState(false);
  const passage = segments[segment];
  return (
    <span className="flex flex-col gap-1">
      <span className="flex items-start justify-between gap-2">
        <span className="text-sm">{text}</span>
        {passage && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className="text-mute hover:text-ink inline-flex shrink-0 items-center gap-1 text-xs underline-offset-2 hover:underline"
          >
            <Quote aria-hidden className="size-3" />
            {open ? "Hide source" : "Source"}
          </button>
        )}
      </span>
      {open && passage && (
        <span className="bg-soft rounded-xl px-3 py-2 text-xs" data-testid="source-passage">
          <Passage segment={passage} index={segment} />
        </span>
      )}
    </span>
  );
}

function Summary({
  detail: c,
  segments,
  onConfirmed,
}: {
  detail: ConversationDetail;
  segments: Segment[];
  onConfirmed: () => void;
}) {
  const fmt = useFormat();
  const router = useRouter();
  const s = c.summary!;
  const confirmed = s.confirmedAt !== null;
  const [tasks, setTasks] = useState(() =>
    s.nextSteps.map((n) => ({ title: n.text.slice(0, 140), dueInDays: n.dueInDays, keep: true })),
  );
  const [people, setPeople] = useState(() =>
    s.people.map((p) => ({
      contactId: p.contactId ?? "",
      role: p.suggestedRole,
      keep: p.contactId !== null && !p.alreadyMember,
    })),
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const canConfirm = c.canEdit && !confirmed;

  const confirm = () =>
    start(async () => {
      setProblem(null);
      const res = await confirmSummaryAction({
        eventId: c.eventId,
        tasks: tasks
          .map((t, step) => ({ ...t, step }))
          .filter((t) => t.keep && t.title.trim())
          .map(({ step, title, dueInDays }) => ({ step, title, dueInDays })),
        members: c.opportunityId
          ? people
              .filter((p) => p.keep && p.contactId)
              .map(({ contactId, role }) => ({ contactId, role }))
          : [],
      });
      if (!res.ok) return void setProblem(res.error.message);
      const made = [
        res.data.tasks ? `${res.data.tasks} ${res.data.tasks === 1 ? "task" : "tasks"}` : null,
        res.data.members
          ? `${res.data.members} committee ${res.data.members === 1 ? "member" : "members"}`
          : null,
      ].filter(Boolean);
      notify.success(
        made.length ? `Summary confirmed: ${made.join(" and ")} added` : "Summary confirmed",
      );
      window.dispatchEvent(new Event("ballo:tasks-changed"));
      router.refresh();
      onConfirmed();
    });

  return (
    <div className="flex flex-col gap-4" data-testid="conversation-summary">
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-sm font-semibold">Summary by Brutus</h4>
          <span className="text-mute text-xs">
            {confirmed ? `Confirmed ${fmt.date(s.confirmedAt!)}` : "Not confirmed yet"}
          </span>
        </div>
        <ul className="flex flex-col gap-2">
          {s.lines.map((l, i) => (
            <li key={i}>
              <SourcedLine text={l.text} segment={l.segment} segments={segments} />
            </li>
          ))}
        </ul>
      </div>

      {s.objections.length > 0 && (
        <div className="flex flex-col gap-2">
          <h4 className="text-sm font-semibold">Objections raised</h4>
          <ul className="flex flex-col gap-2">
            {s.objections.map((l, i) => (
              <li key={i}>
                <SourcedLine text={l.text} segment={l.segment} segments={segments} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {s.nextSteps.length > 0 && (
        <fieldset className="flex flex-col gap-2" disabled={!canConfirm}>
          <legend className="mb-1 text-sm font-semibold">
            {confirmed ? "Next steps" : "Suggested tasks"}
          </legend>
          {s.nextSteps.map((n, i) => (
            <div key={i} className="flex flex-col gap-1">
              {canConfirm && (
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={tasks[i]!.keep}
                    aria-label={`Create the task ${tasks[i]!.title}`}
                    onChange={() =>
                      setTasks((all) => all.map((t, j) => (j === i ? { ...t, keep: !t.keep } : t)))
                    }
                    className="size-4 shrink-0"
                  />
                  <input
                    value={tasks[i]!.title}
                    maxLength={140}
                    aria-label={`Task ${i + 1}`}
                    onChange={(e) =>
                      setTasks((all) =>
                        all.map((t, j) => (j === i ? { ...t, title: e.target.value } : t)),
                      )
                    }
                    className={FIELD}
                  />
                  <span className="text-mute shrink-0 text-xs whitespace-nowrap">
                    in {n.dueInDays} {n.dueInDays === 1 ? "day" : "days"}
                  </span>
                </div>
              )}
              <SourcedLine
                text={canConfirm ? "" : n.text}
                segment={n.segment}
                segments={segments}
              />
            </div>
          ))}
        </fieldset>
      )}

      {s.people.length > 0 && (
        <fieldset className="flex flex-col gap-2" disabled={!canConfirm}>
          <legend className="mb-1 text-sm font-semibold">People named</legend>
          {s.people.map((p, i) => (
            <div key={i} className="flex flex-col gap-1.5">
              <SourcedLine
                text={`${p.name}${p.role ? `, ${p.role}` : ""}${p.alreadyMember ? " (already on the committee)" : ""}`}
                segment={p.segment}
                segments={segments}
              />
              {canConfirm && c.opportunityId && !p.alreadyMember && (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="checkbox"
                    checked={people[i]!.keep}
                    disabled={!people[i]!.contactId}
                    aria-label={`Add ${p.name} to the buying committee`}
                    onChange={() =>
                      setPeople((all) => all.map((x, j) => (j === i ? { ...x, keep: !x.keep } : x)))
                    }
                    className="size-4 shrink-0"
                  />
                  <select
                    value={people[i]!.contactId}
                    aria-label={`Contact for ${p.name}`}
                    onChange={(e) =>
                      setPeople((all) =>
                        all.map((x, j) =>
                          j === i
                            ? { ...x, contactId: e.target.value, keep: e.target.value !== "" }
                            : x,
                        ),
                      )
                    }
                    className={cn(FIELD, "w-auto min-w-0 flex-1")}
                  >
                    <option value="">Not a contact yet</option>
                    {c.contacts.map((contact) => (
                      <option key={contact.id} value={contact.id}>
                        {contact.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={people[i]!.role}
                    aria-label={`Committee role for ${p.name}`}
                    onChange={(e) =>
                      setPeople((all) =>
                        all.map((x, j) =>
                          j === i ? { ...x, role: e.target.value as CommitteeRole } : x,
                        ),
                      )
                    }
                    className={cn(FIELD, "w-auto")}
                  >
                    {Object.values(CommitteeRole).map((role) => (
                      <option key={role} value={role}>
                        {ROLE_LABEL[role]}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          ))}
          {canConfirm && !c.opportunityId && (
            <p className="text-mute text-xs">
              Committee members belong to a deal. Capture the conversation from the deal to add
              them.
            </p>
          )}
        </fieldset>
      )}

      {canConfirm && (
        <div className="flex flex-col gap-2">
          <p className="text-mute text-xs">
            Nothing is created until you confirm. Untick anything you don&apos;t want.
          </p>
          <div>
            <AppButton variant="hero" onClick={confirm} loading={busy}>
              Confirm summary
            </AppButton>
          </div>
        </div>
      )}
      {problem && (
        <p role="alert" className="text-danger text-sm">
          {problem}
        </p>
      )}
    </div>
  );
}

/** A recording with no transcript yet: the rep pastes what was said. */
function AddNotes({
  target,
  eventId,
  canRecord,
  onSaved,
}: {
  target: Target;
  eventId: string;
  /** Recording is on and this conversation has no recording yet. */
  canRecord: boolean;
  onSaved: () => void;
}) {
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, start] = useTransition();

  const save = () => {
    if (file && !consent) return setProblem(CONSENT_NEEDED);
    if (!file && notes.trim().length < 20) {
      return setProblem("Paste what was said (a few sentences at least).");
    }
    start(async () => {
      setProblem(null);
      const body = new FormData();
      body.set("type", target.type);
      body.set("id", target.id);
      body.set("eventId", eventId);
      body.set("notes", notes);
      body.set("consent", String(consent));
      if (file) body.set("file", file);
      const res = await send(body);
      if (!res.data) return void setProblem(res.error?.message ?? "Try again.");
      notify.success(savedMessage(res.data));
      onSaved();
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-mute text-xs">
          No transcript yet. Paste what was said and Brutus writes the summary.
        </span>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={4}
          maxLength={20000}
          className={FIELD}
        />
      </label>
      {canRecord && (
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-mute text-xs">Or add the recording (up to 10 MB)</span>
          <input
            type="file"
            accept={RECORDING_ACCEPT}
            className="text-sm"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setProblem(null);
              const check = f ? checkRecording({ name: f.name, size: f.size }) : null;
              if (check && !check.ok) {
                e.target.value = "";
                setFile(null);
                return setProblem(check.reason);
              }
              setFile(f);
            }}
          />
        </label>
      )}
      {file && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
            className="mt-0.5 size-4 shrink-0"
          />
          <span>The other person was told this conversation was being recorded.</span>
        </label>
      )}
      <div>
        <AppButton variant="secondary" onClick={save} loading={busy}>
          Save and summarise
        </AppButton>
      </div>
      {problem && (
        <p role="alert" className="text-danger text-sm">
          {problem}
        </p>
      )}
    </div>
  );
}
