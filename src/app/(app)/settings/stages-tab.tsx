"use client";

import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { Info, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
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
import { PillField } from "@/components/shared/pill-field";
import {
  createPipelineAction,
  deletePipelineAction,
  renamePipelineAction,
  saveStageSettingsAction,
} from "@/modules/pipeline/actions";
import { useSettingsHref } from "@/components/settings/use-settings-href";
import { stageFieldErrors } from "@/modules/pipeline/service";
import {
  MAIN_PIPELINE,
  MAX_PIPELINE_NAME,
  type StageField,
  type StageSettingsView,
} from "@/modules/pipeline/types";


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
  // Keyed by pipeline: switching pipelines starts the editor again on that pipeline's stages.
  return (
    <div className="flex flex-col gap-4">
      <PipelinesCard view={view} />
      <StagesForm key={view.pipeline} view={view} />
    </div>
  );
}

/**
 * E22-05: the organisation's pipelines. One sales process is one pipeline; a second one (say
 * renewals, or tenders) has its own stages and its own board. The main pipeline always stays.
 */
function PipelinesCard({ view }: { view: StageSettingsView }) {
  const router = useRouter();
  const settingsHref = useSettingsHref();
  // One pipeline's stages (the main one has no parameter), on /settings or in a page's dialog.
  const pipelineHref = (key: string) =>
    key === MAIN_PIPELINE ? settingsHref("stages") : settingsHref("stages", { pl: key });
  const current = view.pipelines.find((p) => p.key === view.pipeline) ?? view.pipelines[0];
  const [mode, setMode] = useState<"idle" | "add" | "rename">("idle");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busy, start] = useTransition();
  const atLimit = view.pipelineLimit !== null && view.pipelines.length >= view.pipelineLimit;
  const isMain = current?.key === MAIN_PIPELINE;

  const open = (next: "add" | "rename") => {
    setMode(next);
    setName(next === "rename" ? (current?.name ?? "") : "");
    setError(null);
  };
  const close = () => {
    setMode("idle");
    setError(null);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      const res =
        mode === "add"
          ? await createPipelineAction({ name })
          : await renamePipelineAction(view.pipeline, { name });
      if (!res.ok) {
        setError(res.error.fields?.name ?? res.error.message);
        return;
      }
      notify.success(mode === "add" ? `${name.trim()} pipeline added` : "Pipeline renamed");
      close();
      if (mode === "add") router.push(pipelineHref(res.data), { scroll: false });
      else router.refresh();
    });
  };

  const remove = () =>
    start(async () => {
      const res = await deletePipelineAction(view.pipeline);
      setDeleting(false);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      notify.success(`${current?.name ?? "Pipeline"} pipeline deleted`);
      router.push(pipelineHref(MAIN_PIPELINE), { scroll: false });
    });

  return (
    <section
      aria-labelledby="pipelines-heading"
      className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
    >
      <div>
        <h2 id="pipelines-heading" className="text-lg font-semibold">
          Pipelines
        </h2>
        <p className="text-mute mt-1 max-w-[720px] text-sm leading-normal">
          A pipeline is one way of selling, with its own stages and its own board. Most teams need
          one. Add another when a different kind of deal moves through different steps, for example
          renewals or tenders.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <nav aria-label="Pipelines" className="flex flex-wrap gap-1.5">
          {view.pipelines.map((p) => {
            const active = p.key === view.pipeline;
            return (
              <Link
                key={p.key}
                href={pipelineHref(p.key)}
                scroll={false}
                aria-current={active ? "page" : undefined}
                className={
                  active
                    ? "bg-ink text-shell inline-flex h-9 items-center gap-2 rounded-full px-4 text-sm font-semibold"
                    : "bg-main hover:bg-line inline-flex h-9 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors"
                }
              >
                {p.name}
                <span className={active ? "text-shell/70 text-xs" : "text-mute text-xs"}>
                  {p.deals} {p.deals === 1 ? "deal" : "deals"}
                </span>
              </Link>
            );
          })}
        </nav>
        {mode === "idle" && (
          <AppButton
            variant="secondary"
            size="sm"
            icon={Plus}
            onClick={() => open("add")}
            disabled={atLimit}
          >
            Add a pipeline
          </AppButton>
        )}
      </div>
      {atLimit && mode === "idle" && (
        <p className="text-mute text-sm">
          Your plan includes {view.pipelineLimit}{" "}
          {view.pipelineLimit === 1 ? "pipeline" : "pipelines"}. Upgrade the plan to add more.
        </p>
      )}
      {mode !== "idle" && (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2.5" noValidate>
          <PillField
            label={mode === "add" ? "Name of the new pipeline" : "Pipeline name"}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            error={error ?? undefined}
            maxLength={MAX_PIPELINE_NAME}
            autoFocus
            className="w-full sm:w-[320px]"
          />
          <div className="flex gap-2.5 pb-px">
            <AppButton type="submit" loading={busy}>
              {mode === "add" ? "Add pipeline" : "Save name"}
            </AppButton>
            <AppButton type="button" variant="secondary" onClick={close} disabled={busy}>
              Cancel
            </AppButton>
          </div>
        </form>
      )}
      {mode === "idle" && current && (
        <div className="flex flex-wrap items-center gap-2.5">
          <AppButton variant="secondary" size="sm" icon={Pencil} onClick={() => open("rename")}>
            Rename {current.name}
          </AppButton>
          {!isMain && (
            <AppButton
              variant="secondary"
              size="sm"
              icon={Trash2}
              onClick={() => setDeleting(true)}
              disabled={current.deals > 0}
            >
              Delete {current.name}
            </AppButton>
          )}
          {!isMain && current.deals > 0 && (
            <p className="text-mute text-sm">
              It holds {current.deals} {current.deals === 1 ? "deal" : "deals"}, so it cannot be
              deleted.
            </p>
          )}
        </div>
      )}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        icon={Trash2}
        destructive
        title={`Delete the ${current?.name ?? ""} pipeline?`}
        description="Its stages and its board go with it. It holds no deals, so no deal is lost."
        actionLabel="Delete pipeline"
        busyLabel="Deleting"
        busy={busy}
        onConfirm={remove}
      />
    </section>
  );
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
      const res = await saveStageSettingsAction(toRows(stages), view.pipeline);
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
          Name each stage the way your team talks, put them in the order a deal moves through them,
          and set how likely a deal in each is to be won. Add the stages your sale needs and remove
          the ones it does not; keep at least two open stages. The names show on the board, the
          dashboards and every deal, and the win probabilities feed each deal&apos;s score.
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
