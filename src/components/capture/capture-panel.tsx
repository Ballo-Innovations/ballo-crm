"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Mic, Square, Upload } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import {
  draftCaptureAction,
  saveCaptureAction,
  transcribeVoiceNoteAction,
} from "@/modules/capture/actions";
import { CAPTURE_TYPES, type CaptureDraft, type CaptureType } from "@/modules/capture/service";

const KIND_LABEL: Record<CaptureType, string> = {
  CALL: "Call",
  MEETING: "Meeting",
  DEMO: "Demo",
  NOTE: "Note",
};
const MAX_AUDIO_BYTES = 8 * 1024 * 1024;
const FIELD =
  "border-line bg-card w-full rounded-xl border px-3 py-2 text-sm outline-none focus:border-ink";

type Stage = { key: string; name: string };
type Draft = Omit<CaptureDraft, "tasks"> & {
  tasks: { title: string; dueInDays: number; keep: boolean }[];
};

const toDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

/**
 * E21-09: capture a call or meeting on a deal or account. Paste what was said, record a voice
 * note or upload one; Brutus drafts the summary, tasks and a stage change; the person checks and
 * changes the draft, and only then is anything saved.
 */
export function CapturePanel({ type, id }: { type: "account" | "opportunity"; id: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [stages, setStages] = useState<Stage[]>([]);
  const [source, setSource] = useState<"ai" | "rules" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [busy, start] = useTransition();
  const recorder = useRef<MediaRecorder | null>(null);

  useEffect(() => () => recorder.current?.stream.getTracks().forEach((t) => t.stop()), []);

  const transcribe = (blob: Blob) => {
    if (blob.size > MAX_AUDIO_BYTES) return setProblem("Keep the voice note under 8 MB.");
    start(async () => {
      setProblem(null);
      const audio = await toDataUrl(blob);
      const res = await transcribeVoiceNoteAction({ audio });
      if (!res.ok) return void setProblem(res.error.message);
      if (!res.data) {
        return void setProblem(
          "Brutus couldn't transcribe that just now. Type or paste what was said instead.",
        );
      }
      setText((t) => (t ? `${t}\n\n${res.data}` : res.data!));
      notify.success("Voice note transcribed");
    });
  };

  const record = async () => {
    if (recording) return recorder.current?.stop();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const parts: Blob[] = [];
      rec.ondataavailable = (e) => parts.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        setRecording(false);
        transcribe(new Blob(parts, { type: rec.mimeType || "audio/webm" }));
      };
      recorder.current = rec;
      rec.start();
      setRecording(true);
    } catch {
      setProblem("The microphone isn't available. Upload a voice note or paste the text.");
    }
  };

  const makeDraft = () =>
    start(async () => {
      setProblem(null);
      const res = await draftCaptureAction({ type, id, text });
      if (!res.ok) return void setProblem(res.error.fields?.text ?? res.error.message);
      setDraft({
        ...res.data.draft,
        tasks: res.data.draft.tasks.map((t) => ({ ...t, keep: true })),
      });
      setStages(res.data.stages);
      setSource(res.data.source);
    });

  const save = () =>
    start(async () => {
      if (!draft) return;
      setProblem(null);
      const res = await saveCaptureAction({
        type,
        id,
        kind: draft.type,
        title: draft.title,
        summary: draft.summary,
        transcript: text,
        tasks: draft.tasks
          .filter((t) => t.keep && t.title.trim())
          .map((t) => ({ title: t.title, dueInDays: t.dueInDays })),
        stage: draft.stage,
      });
      if (!res.ok) return void setProblem(res.error.message);
      notify.success("Saved to the timeline");
      window.dispatchEvent(new Event("ballo:tasks-changed"));
      setOpen(false);
      setDraft(null);
      setText("");
      router.refresh();
    });

  if (!open) {
    return (
      <AppButton variant="secondary" icon={Mic} onClick={() => setOpen(true)}>
        Capture a call or meeting
      </AppButton>
    );
  }

  return (
    <section
      aria-labelledby={`capture-${id}`}
      data-testid="capture"
      className="border-line flex flex-col gap-3 rounded-2xl border p-4"
    >
      <h3 id={`capture-${id}`} className="text-base font-semibold">
        Capture a call or meeting
      </h3>

      {!draft ? (
        <>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-mute text-xs">
              Paste notes or a transcript, or record a voice note
            </span>
            <textarea
              name="capture-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={6}
              maxLength={20000}
              className={FIELD}
              placeholder="Met Ruth at their office. She wants a proposal by Friday..."
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <AppButton
              variant="secondary"
              icon={recording ? Square : Mic}
              onClick={() => void record()}
              disabled={busy && !recording}
            >
              {recording ? "Stop and transcribe" : "Record"}
            </AppButton>
            <label className="border-line hover:bg-soft inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border px-4 text-sm font-semibold">
              <Upload aria-hidden className="size-4" />
              Upload voice note
              <input
                type="file"
                accept="audio/*"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) transcribe(f);
                }}
              />
            </label>
            <AppButton
              variant="hero"
              onClick={makeDraft}
              loading={busy && !recording}
              disabled={recording}
            >
              Draft it
            </AppButton>
            <AppButton variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </AppButton>
          </div>
        </>
      ) : (
        <>
          <p className="text-mute text-xs">
            {source === "ai" ? "Drafted by Brutus." : "Drafted from your words."} Check it, then
            save. Nothing is saved until you do.
          </p>
          <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-mute text-xs">What it was</span>
              <select
                value={draft.type}
                onChange={(e) => setDraft({ ...draft, type: e.target.value as CaptureType })}
                className={FIELD}
              >
                {CAPTURE_TYPES.map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABEL[k]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-mute text-xs">Title</span>
              <input
                value={draft.title}
                maxLength={120}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                className={FIELD}
              />
            </label>
          </div>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-mute text-xs">Summary</span>
            <textarea
              value={draft.summary}
              rows={3}
              maxLength={1800}
              onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
              className={FIELD}
            />
          </label>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="text-mute mb-1 text-xs">Follow-up tasks</legend>
            {draft.tasks.length === 0 && <p className="text-mute text-sm">No follow-ups found.</p>}
            {draft.tasks.map((t, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={t.keep}
                  aria-label={`Keep the task ${t.title}`}
                  onChange={() =>
                    setDraft({
                      ...draft,
                      tasks: draft.tasks.map((x, j) => (j === i ? { ...x, keep: !x.keep } : x)),
                    })
                  }
                  className="size-4 shrink-0"
                />
                <input
                  value={t.title}
                  maxLength={140}
                  aria-label={`Task ${i + 1}`}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      tasks: draft.tasks.map((x, j) =>
                        j === i ? { ...x, title: e.target.value } : x,
                      ),
                    })
                  }
                  className={FIELD}
                />
                <span className="text-mute shrink-0 text-xs whitespace-nowrap">
                  in {t.dueInDays} {t.dueInDays === 1 ? "day" : "days"}
                </span>
              </div>
            ))}
          </fieldset>
          {type === "opportunity" && stages.length > 0 && (
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-mute text-xs">Move the stage</span>
              <select
                value={draft.stage ?? ""}
                onChange={(e) => setDraft({ ...draft, stage: e.target.value || null })}
                className={FIELD}
              >
                <option value="">Leave it where it is</option>
                {stages.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <AppButton variant="hero" onClick={save} loading={busy}>
              Save
            </AppButton>
            <AppButton variant="ghost" onClick={() => setDraft(null)} disabled={busy}>
              Back to the text
            </AppButton>
          </div>
        </>
      )}
      {problem && (
        <p role="alert" className="text-danger text-sm">
          {problem}
        </p>
      )}
    </section>
  );
}
