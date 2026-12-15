"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  CircleAlert,
  PhoneCall,
  PhoneForwarded,
  PhoneMissed,
  PhoneOff,
  Voicemail,
  type LucideIcon,
} from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { useFormat } from "@/components/shared/organisation-locale";
import {
  placeCallAction,
  refreshCallAction,
  saveVoicemailMessageAction,
  wrapUpCallAction,
} from "@/modules/calls/actions";
import { OUTCOME_LABEL, canLeaveVoicemail, suggestedTask } from "@/modules/calls/service";
import {
  NOTE_MAX,
  VOICEMAIL_MAX,
  type CallSettings,
  type CallTarget,
  type CallView,
} from "@/modules/calls/types";
import { formatPhone } from "@/modules/accounts/phone";
import { formatCallDuration } from "@/modules/integrations/duration";
import type { CallOutcome } from "@/modules/integrations/types";

const FIELD =
  "border-line bg-card w-full rounded-xl border px-3 py-2 text-sm outline-none focus:border-ink";
const POLL_MS = 3_000;
/** A call that has not ended after this many asks is left as it is: it shows as ringing. */
const POLL_LIMIT = 100;

const OUTCOME_ICON: Record<CallOutcome, LucideIcon> = {
  ANSWERED: PhoneCall,
  NO_ANSWER: PhoneMissed,
  BUSY: PhoneOff,
  VOICEMAIL: Voicemail,
};

/** Tomorrow, as the date input wants it. */
function tomorrow(): string {
  const d = new Date(Date.now() + 86_400_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export type CallPerson = {
  target: CallTarget;
  name: string;
  about: string | null;
  phone: string;
  /** The task this call is for, shown above the buttons. */
  taskTitle?: string | null;
};

/**
 * One call from start to wrap-up (E14-11): place it, see how it ended and how long it took
 * without typing either, then add a note and a next task. `onDone` runs when the rep has saved
 * or skipped the wrap-up; `settings` is the caller's own voicemail message and what the server
 * can do.
 */
export function CallPanel({
  person,
  settings,
  onSettings,
  onDone,
  doneLabel = "Done",
}: {
  person: CallPerson;
  settings: CallSettings;
  onSettings: (next: CallSettings) => void;
  onDone: (called: boolean) => void;
  doneLabel?: string;
}) {
  const id = useId();
  const fmt = useFormat();
  const [call, setCall] = useState<CallView | null>(null);
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [withTask, setWithTask] = useState(true);
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState(tomorrow);
  const [dueTime, setDueTime] = useState("09:00");
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState(settings.voicemailMessage);
  const [savingMessage, setSavingMessage] = useState(false);
  const asks = useRef(0);

  // A call that is still ringing is asked about until it ends.
  useEffect(() => {
    if (!call || call.ended) return;
    const timer = window.setInterval(async () => {
      asks.current += 1;
      if (asks.current > POLL_LIMIT) return window.clearInterval(timer);
      const res = await refreshCallAction(call.ref);
      if (res.ok && res.data.ended) {
        setCall(res.data);
        setTitle((t) => t || suggestedTask(res.data.outcome, person.name));
      }
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [call, person.name]);

  async function place(voicemail: boolean) {
    setPlacing(true);
    setError(null);
    const res = await placeCallAction({ ...person.target, voicemail });
    setPlacing(false);
    if (!res.ok) return setError(res.error.message);
    setCall(res.data);
    // The next task starts as what most often follows this outcome; the rep can change it.
    if (res.data.ended) setTitle((t) => t || suggestedTask(res.data.outcome, person.name));
  }

  async function saveMessage() {
    setSavingMessage(true);
    const res = await saveVoicemailMessageAction(message);
    setSavingMessage(false);
    if (!res.ok) return setError(res.error.fields?.message ?? res.error.message);
    onSettings({ ...settings, voicemailMessage: res.data.voicemailMessage });
    setEditing(false);
  }

  async function wrapUp() {
    if (!call) return;
    const task = withTask && title.trim() ? { title, dueDate, dueTime } : undefined;
    if (!note.trim() && !task) return onDone(true);
    setSaving(true);
    setError(null);
    const res = await wrapUpCallAction({ ref: call.ref, note, task });
    setSaving(false);
    if (!res.ok) {
      const fields = res.error.fields ?? {};
      return setError(fields.title ?? fields.dueDate ?? fields.note ?? res.error.message);
    }
    onDone(true);
  }

  const leaveMessage = canLeaveVoicemail(settings.voicemailSupported, settings.voicemailMessage);
  const Icon = call?.outcome ? OUTCOME_ICON[call.outcome] : PhoneForwarded;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-0.5">
        <p className="text-lg font-semibold">{person.name}</p>
        <p className="text-mute text-sm">
          {person.about ? `${person.about} · ` : ""}
          {formatPhone(person.phone)}
        </p>
        {person.taskTitle && <p className="text-sm">Task: {person.taskTitle}</p>}
      </div>

      {error && (
        <p role="alert" className="text-danger flex items-start gap-2 text-sm">
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </p>
      )}

      {!call && (
        <>
          {!settings.live && (
            <p className="text-mute text-sm">
              This server is in test mode: the call goes to the test phone service, not a real
              phone, and is logged as a real one would be.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <AppButton icon={PhoneCall} loading={placing} onClick={() => void place(false)}>
              {placing ? "Calling" : error ? "Try again" : "Call"}
            </AppButton>
            {leaveMessage && (
              <AppButton
                variant="tertiary"
                icon={Voicemail}
                disabled={placing}
                onClick={() => void place(true)}
              >
                Call, leave my message if no answer
              </AppButton>
            )}
            <AppButton variant="ghost" disabled={placing} onClick={() => onDone(false)}>
              {doneLabel === "Done" ? "Cancel" : "Skip"}
            </AppButton>
          </div>
          {settings.voicemailSupported && (
            <div className="bg-soft flex flex-col gap-2 rounded-2xl p-3">
              {editing ? (
                <>
                  <label htmlFor={`${id}-vm`} className="text-xs font-semibold">
                    My voicemail message
                  </label>
                  <textarea
                    id={`${id}-vm`}
                    rows={3}
                    maxLength={VOICEMAIL_MAX}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Hello, this is [your name]. I called about your enquiry. Please call me back on this number."
                    className={FIELD}
                  />
                  <div className="flex flex-wrap gap-2">
                    <AppButton size="sm" loading={savingMessage} onClick={() => void saveMessage()}>
                      Save message
                    </AppButton>
                    <AppButton
                      size="sm"
                      variant="ghost"
                      disabled={savingMessage}
                      onClick={() => {
                        setMessage(settings.voicemailMessage);
                        setEditing(false);
                      }}
                    >
                      Cancel
                    </AppButton>
                  </div>
                </>
              ) : (
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="min-w-0 flex-1 text-sm">
                    <span className="font-semibold">My voicemail message: </span>
                    <span className={settings.voicemailMessage ? "" : "text-mute"}>
                      {settings.voicemailMessage ||
                        "none yet. Save one to leave it with one click when nobody picks up."}
                    </span>
                  </p>
                  <AppButton size="sm" variant="ghost" onClick={() => setEditing(true)}>
                    {settings.voicemailMessage ? "Edit" : "Write one"}
                  </AppButton>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {call && !call.ended && (
        <p role="status" className="flex items-center gap-2 text-sm font-semibold">
          <PhoneForwarded aria-hidden className="size-4 animate-pulse" />
          Ringing {person.name}. This updates when the call ends.
        </p>
      )}

      {call?.ended && call.outcome && (
        <>
          <div role="status" className="bg-soft flex items-center gap-3 rounded-2xl p-3">
            <Icon aria-hidden className="size-5 shrink-0" />
            <div className="min-w-0">
              <p className="font-semibold">
                {OUTCOME_LABEL[call.outcome]}
                {call.outcome === "ANSWERED" && call.durationSeconds
                  ? ` · ${formatCallDuration(call.durationSeconds)}`
                  : ""}
                {call.voicemailLeft ? " · message left" : ""}
              </p>
              <p className="text-mute text-xs">
                Logged at {fmt.time(call.startedAt)}. Nothing to type.
              </p>
            </div>
          </div>

          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Note</span>
            <textarea
              rows={3}
              maxLength={NOTE_MAX}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="What was said, in a line or two"
              className={FIELD}
            />
          </label>

          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-3 text-sm">
              <KitCheckbox
                id={`${id}-task`}
                checked={withTask}
                onChange={() => setWithTask((v) => !v)}
              />
              <label htmlFor={`${id}-task`} className="font-semibold">
                Add a next task
              </label>
            </div>
            {withTask && (
              <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-mute text-xs">What</span>
                  <input
                    value={title}
                    maxLength={140}
                    onChange={(e) => setTitle(e.target.value)}
                    className={FIELD}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-mute text-xs">Due</span>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className={FIELD}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-mute text-xs">Time</span>
                  <input
                    type="time"
                    value={dueTime}
                    onChange={(e) => setDueTime(e.target.value)}
                    className={FIELD}
                  />
                </label>
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <AppButton loading={saving} onClick={() => void wrapUp()}>
              {doneLabel === "Done" ? "Save" : `Save and ${doneLabel.toLowerCase()}`}
            </AppButton>
            <AppButton variant="ghost" disabled={saving} onClick={() => onDone(true)}>
              {doneLabel === "Done" ? "Close without a note" : `${doneLabel} without a note`}
            </AppButton>
          </div>
        </>
      )}
    </div>
  );
}
