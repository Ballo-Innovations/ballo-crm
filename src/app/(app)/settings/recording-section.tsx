"use client";

import { useState, useTransition } from "react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { Switch } from "@/components/ui/switch";
import { saveRecordingSettingsAction } from "@/modules/conversations/actions";
import { RETENTION_MAX_DAYS, RETENTION_MIN_DAYS } from "@/modules/conversations/service";

export type RecordingSettings = { callRecording: boolean; recordingRetentionDays: number };

/**
 * Settings, Data protection (E16-05): whether call and meeting recordings are kept, and for how
 * long. Off by default; a recording is only ever kept when the rep also confirms the other
 * person was told.
 */
export function RecordingSection({ settings }: { settings: RecordingSettings | "error" }) {
  const start0 = settings === "error" ? null : settings;
  const [on, setOn] = useState(start0?.callRecording ?? false);
  const [days, setDays] = useState(String(start0?.recordingRetentionDays ?? 365));
  const [saved, setSaved] = useState(start0);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, start] = useTransition();

  if (settings === "error") {
    return (
      <section className="bg-card rounded-card p-4 text-sm md:p-[26px]">
        <h2 className="text-lg font-semibold">Call and meeting recordings</h2>
        <p className="text-mute mt-1">The recording settings didn&apos;t load. Reload the page.</p>
      </section>
    );
  }
  const dirty =
    saved !== null && (on !== saved.callRecording || days !== String(saved.recordingRetentionDays));

  const save = () =>
    start(async () => {
      setProblem(null);
      const res = await saveRecordingSettingsAction({
        callRecording: on,
        recordingRetentionDays: days,
      });
      if (!res.ok) {
        return void setProblem(res.error.fields?.recordingRetentionDays ?? res.error.message);
      }
      setSaved(res.data);
      setDays(String(res.data.recordingRetentionDays));
      notify.success(res.data.callRecording ? "Recording is on" : "Recording is off");
    });

  return (
    <section
      aria-labelledby="dp-recording"
      className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
    >
      <div className="flex flex-col gap-1">
        <h2 id="dp-recording" className="text-lg font-semibold">
          Call and meeting recordings
        </h2>
        <p className="text-mute text-sm">
          When this is on, your team can keep a recording of a call or meeting on a deal or an
          account. Each time, they must confirm the other person was told. Pasted notes and
          summaries work either way.
        </p>
      </div>
      <label className="flex items-center gap-3 text-sm">
        <Switch
          checked={on}
          onCheckedChange={setOn}
          aria-label="Keep call and meeting recordings"
        />
        <span>{on ? "Recordings are kept" : "Recordings are not kept"}</span>
      </label>
      <label className="flex flex-col gap-1 text-sm sm:max-w-xs">
        <span className="text-mute text-xs">
          Keep each recording for (days, {RETENTION_MIN_DAYS} to {RETENTION_MAX_DAYS})
        </span>
        <input
          type="number"
          inputMode="numeric"
          min={RETENTION_MIN_DAYS}
          max={RETENTION_MAX_DAYS}
          value={days}
          onChange={(e) => setDays(e.target.value)}
          aria-invalid={problem ? true : undefined}
          className="border-line bg-card focus:border-ink w-full rounded-xl border px-3 py-2 text-sm outline-none"
        />
      </label>
      {problem && (
        <p role="alert" className="text-danger text-sm">
          {problem}
        </p>
      )}
      <div>
        <AppButton variant="hero" onClick={save} loading={busy} disabled={!dirty}>
          Save
        </AppButton>
      </div>
    </section>
  );
}
