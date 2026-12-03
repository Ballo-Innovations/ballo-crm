"use client";

import { useRef, useState, useTransition } from "react";
import { Info, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { ErrorState, GhostRows, LoaderPill } from "@/components/shared/page-states";
import {
  type EditorStage,
  errorsAfterChange,
  StageEditor,
  type StageErrors,
  toEditorStages,
} from "@/components/shared/stage-editor";
import { saveStageSettingsAction } from "@/modules/pipeline/actions";
import { stageFieldErrors } from "@/modules/pipeline/service";
import type { StageField, StageSettingsView } from "@/modules/pipeline/types";

const FIX_TOAST = "stage-settings-errors";

/** What is compared to tell whether anything changed (an emptied probability is NaN). */
const fingerprint = (stages: EditorStage[]) =>
  JSON.stringify(stages.map(({ stage, name, probability }) => [stage, name, probability]));

/** What is sent: the rows without the screen's own ids. */
const toRows = (stages: EditorStage[]) =>
  stages.map(({ stage, name, probability }) => ({ stage, name, probability }));

/**
 * Settings, Pipeline stages (E12-17, E12-18): the pipeline an organisation chose at onboarding,
 * changed later: names, win probabilities, order, and open stages added or removed. Same editor,
 * same rules and the same audited save as onboarding. ADMIN only.
 */
export function StagesTab({ view }: { view: StageSettingsView | "error" }) {
  const router = useRouter();
  if (view === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState
          title="Couldn't load the pipeline stages"
          text="The server didn't respond. Your stages are safe: try again in a moment."
          onRetry={() => router.refresh()}
        />
      </section>
    );
  }
  return <StagesForm view={view} />;
}

function StagesForm({ view }: { view: StageSettingsView }) {
  const router = useRouter();
  const section = useRef<HTMLElement>(null);
  const [saved, setSaved] = useState(() => toEditorStages(view.stages));
  const [customised, setCustomised] = useState(view.customised);
  const [stages, setStages] = useState(saved);
  const [errors, setErrors] = useState<StageErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [saving, start] = useTransition();
  const dirty = fingerprint(stages) !== fingerprint(saved);
  const total = view.openDealTotal;

  const change = (next: EditorStage[], touched: { uid: string; fields: StageField[] }[]) => {
    setErrors((all) => errorsAfterChange(all, stages, next, touched));
    setStages(next);
    setFormError(null);
    notify.dismiss(FIX_TOAST);
  };

  const discard = () => {
    setStages(saved);
    setErrors({});
    setFormError(null);
    notify.dismiss(FIX_TOAST);
  };

  const save = () =>
    start(async () => {
      const res = await saveStageSettingsAction(toRows(stages));
      setConfirming(false);
      if (res.ok) {
        const fresh = toEditorStages(res.data);
        setSaved(fresh);
        setStages(fresh);
        setCustomised(true);
        setErrors({});
        setFormError(null);
        notify.dismiss(FIX_TOAST);
        notify.success(
          total === 0
            ? "Pipeline stages saved"
            : `Pipeline stages saved. ${total} open ${total === 1 ? "deal" : "deals"} rescored.`,
        );
        router.refresh();
        return;
      }
      const refused = stageFieldErrors(res.error.fields);
      setErrors(refused.fields);
      if (Object.keys(refused.fields).length) {
        setFormError(null);
        notify.error("Fix the highlighted fields", { id: FIX_TOAST });
        // After the dialog has closed and handed focus back, move it to the first refusal.
        setTimeout(
          () => section.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(),
          50,
        );
      } else {
        setFormError(refused.form ?? res.error.message);
      }
    });

  return (
    <section
      ref={section}
      aria-labelledby="stages-heading"
      className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
    >
      <div>
        <h2 id="stages-heading" className="text-lg font-semibold">
          Pipeline stages
        </h2>
        <p className="text-mute mt-1 max-w-[720px] text-sm leading-normal">
          Name each stage the way your team talks, put them in the order a deal moves through
          them, and set how likely a deal in each is to be won. Add the stages your sale needs and
          remove the ones it does not; keep at least two open stages. The names show on the board,
          the dashboards and every deal, and the win probabilities feed each deal&apos;s score.
        </p>
      </div>
      {!customised && (
        <p
          data-testid="stages-standard"
          className="bg-main text-mute flex items-start gap-2 rounded-2xl px-4 py-3 text-sm"
        >
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          You are using the standard stages. Nothing has been changed for your organisation yet.
        </p>
      )}
      {formError && (
        <p
          role="alert"
          className="bg-danger/10 text-danger flex items-start gap-2 rounded-2xl px-4 py-3 text-sm font-medium"
        >
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          {formError}
        </p>
      )}
      <StageEditor
        stages={stages}
        errors={errors}
        deals={view.deals}
        onChange={change}
        disabled={saving}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-mute text-sm" aria-live="polite">
          {dirty ? "You have unsaved changes." : "No unsaved changes."}
        </p>
        <div className="flex flex-wrap gap-2.5">
          <AppButton variant="secondary" onClick={discard} disabled={!dirty || saving}>
            Discard changes
          </AppButton>
          <AppButton onClick={() => setConfirming(true)} disabled={!dirty || saving}>
            Save stages
          </AppButton>
        </div>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        icon={RefreshCw}
        title="Save these pipeline stages?"
        description={
          total === 0
            ? "Every open deal will be rescored with the new win probabilities. You have no open deals yet, so no score changes today."
            : `Every open deal will be rescored with the new win probabilities: ${total} ${total === 1 ? "deal" : "deals"} now. Scores and grades may change.`
        }
        actionLabel="Save and rescore"
        busyLabel="Saving and rescoring"
        busy={saving}
        onConfirm={save}
      />
    </section>
  );
}

/** While the stages are read: the card with placeholder rows. */
export function StagesLoading() {
  return (
    <section
      aria-busy
      className="bg-card rounded-card flex flex-col items-start gap-4 p-4 md:p-[26px]"
    >
      <LoaderPill label="Loading pipeline stages" />
      <div className="w-full">
        <GhostRows count={6} />
      </div>
    </section>
  );
}
