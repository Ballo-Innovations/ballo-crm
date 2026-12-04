"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Search } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DataTable, type Column } from "@/components/shared/data-table";
import {
  DockedDrawer,
  DockedSplit,
  DrawerActions,
  useOpenParam,
} from "@/components/shared/docked-drawer";
import { EmptyState, ErrorState } from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import { cn } from "@/lib/utils";
import { useSectors } from "@/components/sectors/sectors-provider";
import { SectorOptions } from "@/components/sectors/sector-options";
import { sectorName } from "@/modules/sectors/service";
import { StageName, useStageConfig } from "@/components/pipeline/stage-settings";
import { openStages, stageName } from "@/modules/pipeline/service";
import {
  createObjectionAction,
  deleteObjectionAction,
  saveGuideAction,
  updateObjectionAction,
} from "@/modules/playbook/actions";
import { matchObjections } from "@/modules/playbook/service";
import type { GuideView, ObjectionView, PlaybookView } from "@/modules/playbook/types";

const FIELD =
  "bg-soft focus:bg-card focus:border-ink rounded-[18px] border-[1.5px] border-transparent px-4 text-[15px] font-normal outline-none";

const OBJECTION_COLUMNS: Column<ObjectionView>[] = [
  {
    key: "text",
    header: "Objection",
    cell: (o) => (
      <span className="min-w-0 leading-tight">
        <span data-objection className="block truncate">
          {o.text}
        </span>
        <span className="text-mute block truncate text-xs font-normal">{o.answer}</span>
      </span>
    ),
  },
  {
    key: "for",
    header: "For",
    lowPriority: true,
    cell: (o) => <ForLabel o={o} />,
  },
];

function ForLabel({ o }: { o: Pick<ObjectionView, "productName" | "sector"> }) {
  const { names } = useSectors();
  const parts = [o.productName, o.sector ? sectorName(names, o.sector) : null].filter(Boolean);
  return parts.length ? (
    <span className="text-xs">{parts.join(" · ")}</span>
  ) : (
    <span className="text-mute text-xs">Every deal</span>
  );
}

const GUIDE_COLUMNS: Column<GuideView>[] = [
  {
    key: "product",
    header: "Product",
    cell: (g) => (
      <span data-guide={`${g.productCode}:${g.stageKey}`} className="block truncate">
        {g.productName}
      </span>
    ),
  },
  {
    key: "stage",
    header: "Stage",
    cell: (g) => (
      <Pill>
        <StageName stage={g.stageKey} />
      </Pill>
    ),
  },
  { key: "count", header: "Questions", numeric: true, cell: (g) => g.questions.length },
];

/**
 * The Playbook page (E15-08): approved answers to objections, and the discovery questions to
 * ask for each product at each stage. Admins and managers keep them; everyone reads them.
 */
export function PlaybookManager({ view }: { view: PlaybookView | "error" }) {
  const router = useRouter();
  const stages = useStageConfig();
  const [openId, setOpenId] = useOpenParam();
  const [query, setQuery] = useState("");
  const objections = useMemo(
    () => (view === "error" ? [] : matchObjections(view.objections, query)),
    [view, query],
  );
  if (view === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="The playbook didn't load" onRetry={() => router.refresh()} />
      </section>
    );
  }
  const objection = openId?.startsWith("o:")
    ? (view.objections.find((o) => o.id === openId.slice(2)) ?? null)
    : null;
  const guide = openId?.startsWith("g:")
    ? (view.guides.find((g) => g.id === openId.slice(2)) ?? null)
    : null;
  const title =
    openId === "new-objection"
      ? "New objection"
      : openId === "new-guide"
        ? "New discovery guide"
        : objection
          ? "Objection"
          : guide
            ? `${guide.productName}, ${stageName(stages, guide.stageKey)}`
            : "Playbook";

  return (
    <DockedSplit>
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <section
          aria-labelledby="objections-h"
          className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="objections-h" className="text-[17px] font-semibold">
                Objections
              </h2>
              <p className="text-mute text-sm">
                What buyers push back with, and the answer the team agreed on.
              </p>
            </div>
            {view.canEdit && (
              <AppButton variant="hero" icon={Plus} onClick={() => setOpenId("new-objection")}>
                Add objection
              </AppButton>
            )}
          </div>
          {view.objections.length > 0 && (
            <label className="bg-soft focus-within:border-ink flex h-11 items-center gap-2 rounded-full border-[1.5px] border-transparent px-4">
              <Search className="text-mute size-4" aria-hidden />
              <span className="sr-only">Search objections</span>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search objections and answers"
                className="min-w-0 flex-1 bg-transparent text-sm outline-none"
              />
            </label>
          )}
          {view.objections.length === 0 ? (
            <EmptyState
              title="No objections yet"
              text={
                view.canEdit
                  ? "Write down what buyers push back with and the answer you want reps to give."
                  : "A manager adds the common objections here, with the answer to give."
              }
              actions={
                view.canEdit ? (
                  <AppButton onClick={() => setOpenId("new-objection")}>Add objection</AppButton>
                ) : null
              }
            />
          ) : objections.length === 0 ? (
            <p className="text-mute py-4 text-center text-sm">
              No objection or answer mentions all of those words.
            </p>
          ) : (
            <DataTable
              label="Objections"
              rows={objections}
              columns={OBJECTION_COLUMNS}
              getRowId={(o) => `o:${o.id}`}
              openId={openId}
              onRowClick={(o) => setOpenId(`o:${o.id}`)}
              compact={!!openId}
            />
          )}
        </section>

        <section
          aria-labelledby="guides-h"
          className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="guides-h" className="text-[17px] font-semibold">
                Discovery guides
              </h2>
              <p className="text-mute text-sm">
                The questions to ask for a product at a stage. A deal shows the guide for its
                products and stage, and reps tick the questions off there.
              </p>
            </div>
            {view.canEdit && (
              <AppButton variant="secondary" icon={Plus} onClick={() => setOpenId("new-guide")}>
                Add guide
              </AppButton>
            )}
          </div>
          {view.guides.length === 0 ? (
            <EmptyState
              title="No discovery guides yet"
              text="A guide lists what to ask for one product at one stage."
              actions={
                view.canEdit ? (
                  <AppButton onClick={() => setOpenId("new-guide")}>Add guide</AppButton>
                ) : null
              }
            />
          ) : (
            <DataTable
              label="Discovery guides"
              rows={view.guides}
              columns={GUIDE_COLUMNS}
              getRowId={(g) => `g:${g.id}`}
              openId={openId}
              onRowClick={(g) => setOpenId(`g:${g.id}`)}
              compact={!!openId}
            />
          )}
        </section>
      </div>

      <DockedDrawer open={!!openId} onClose={() => setOpenId(null)} title={title}>
        {openId === "new-objection" && view.canEdit ? (
          <ObjectionForm key="new" objection={null} view={view} onDone={setOpenId} />
        ) : openId === "new-guide" && view.canEdit ? (
          <GuideForm key="new-guide" guide={null} view={view} onDone={setOpenId} />
        ) : objection ? (
          view.canEdit ? (
            <ObjectionForm
              key={`${objection.id}-${objection.updatedAt}`}
              objection={objection}
              view={view}
              onDone={setOpenId}
            />
          ) : (
            <ObjectionRead objection={objection} />
          )
        ) : guide ? (
          view.canEdit ? (
            <GuideForm
              key={`${guide.id}-${guide.updatedAt}`}
              guide={guide}
              view={view}
              onDone={setOpenId}
            />
          ) : (
            <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm">
              {guide.questions.map((q) => (
                <li key={q}>{q}</li>
              ))}
            </ol>
          )
        ) : (
          openId && (
            <EmptyState title="Not available" text="It may have been removed." actions={null} />
          )
        )}
      </DockedDrawer>
    </DockedSplit>
  );
}

function ObjectionRead({ objection: o }: { objection: ObjectionView }) {
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-[15px] font-semibold">&ldquo;{o.text}&rdquo;</p>
      <p className="whitespace-pre-line">{o.answer}</p>
      <p className="text-mute text-xs">
        For: <ForLabel o={o} />
      </p>
      <AppButton
        variant="secondary"
        size="sm"
        onClick={() =>
          void navigator.clipboard
            .writeText(o.answer)
            .then(() => notify.success("Answer copied"))
            .catch(() => notify.error("Couldn't copy. Select the text instead."))
        }
      >
        Copy answer
      </AppButton>
    </div>
  );
}

function Select({
  label,
  value,
  onChange,
  error,
  children,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5 pt-3 text-[13px] font-semibold">
      <span className={cn("pl-2", error && "text-danger")}>{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={!!error}
        className={cn(FIELD, "h-[50px]", error && "border-danger")}
      >
        {children}
      </select>
      {error && <span className="text-danger pl-2 text-xs font-normal">{error}</span>}
    </label>
  );
}

function TextArea({
  label,
  value,
  onChange,
  error,
  rows = 4,
  help,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  rows?: number;
  help?: string;
}) {
  return (
    <label className="flex flex-col gap-1.5 pt-3 text-[13px] font-semibold">
      <span className={cn("pl-2", error && "text-danger")}>{label}</span>
      <textarea
        rows={rows}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={!!error}
        className={cn(FIELD, "resize-y py-3 leading-relaxed", error && "border-danger")}
      />
      {(error ?? help) && (
        <span className={cn("pl-2 text-xs font-normal", error ? "text-danger" : "text-mute")}>
          {error ?? help}
        </span>
      )}
    </label>
  );
}

function ObjectionForm({
  objection,
  view,
  onDone,
}: {
  objection: ObjectionView | null;
  view: PlaybookView;
  onDone: (id: string | null) => void;
}) {
  const router = useRouter();
  const [values, setValues] = useState({
    text: objection?.text ?? "",
    answer: objection?.answer ?? "",
    productCode: objection?.productCode ?? "",
    sector: objection?.sector ?? "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const [busy, start] = useTransition();
  const set = (k: keyof typeof values) => (v: string) => {
    setValues((s) => ({ ...s, [k]: v }));
    setErrors({});
  };

  function save() {
    start(async () => {
      const res = objection
        ? await updateObjectionAction(objection.id, values)
        : await createObjectionAction(values);
      if (!res.ok) {
        setErrors(res.error.fields ?? {});
        return void notify.error(res.error.message);
      }
      notify.success(objection ? "Objection saved" : "Objection added");
      router.refresh();
      onDone(objection ? null : `o:${res.data.id}`);
    });
  }

  function remove() {
    if (!objection) return;
    start(async () => {
      const res = await deleteObjectionAction(objection.id);
      setConfirming(false);
      if (!res.ok) return void notify.error(res.error.message);
      notify.success("Objection deleted");
      router.refresh();
      onDone(null);
    });
  }

  return (
    <form
      aria-label={objection ? "Edit objection" : "New objection"}
      className="flex flex-col gap-1"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <TextArea
        label="What the buyer says"
        rows={2}
        value={values.text}
        onChange={set("text")}
        error={errors.text}
      />
      <TextArea
        label="The approved answer"
        rows={5}
        value={values.answer}
        onChange={set("answer")}
        error={errors.answer}
      />
      <Select
        label="Product (optional)"
        value={values.productCode}
        onChange={set("productCode")}
        error={errors.productCode}
      >
        <option value="">Any product</option>
        {view.products.map((p) => (
          <option key={p.code} value={p.code}>
            {p.name}
          </option>
        ))}
      </Select>
      <Select
        label="Sector (optional)"
        value={values.sector}
        onChange={set("sector")}
        error={errors.sector}
      >
        <option value="">Any sector</option>
        <SectorOptions current={values.sector || null} />
      </Select>
      <p className="text-mute pt-2 pl-2 text-xs">
        Tied to a product or sector, it is offered only on deals with that product or in that
        sector.
      </p>
      {objection && (
        <div className="pt-3">
          <AppButton
            type="button"
            size="sm"
            variant="tertiary"
            onClick={() => setConfirming(true)}
            disabled={busy}
          >
            Delete objection
          </AppButton>
        </div>
      )}
      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={() => onDone(null)} disabled={busy}>
          Cancel
        </AppButton>
        <AppButton type="submit" loading={busy}>
          {objection ? "Save objection" : "Add objection"}
        </AppButton>
      </DrawerActions>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Delete this objection?"
        description="Reps will no longer find it on deals or in messages."
        actionLabel="Delete"
        busyLabel="Deleting"
        destructive
        busy={busy}
        onConfirm={remove}
      />
    </form>
  );
}

function GuideForm({
  guide,
  view,
  onDone,
}: {
  guide: GuideView | null;
  view: PlaybookView;
  onDone: (id: string | null) => void;
}) {
  const router = useRouter();
  // Guides are for the organisation's open stages (E12-17); a new one starts at the second.
  const choices = openStages(useStageConfig());
  const [productCode, setProductCode] = useState(guide?.productCode ?? "");
  const [stageKey, setStageKey] = useState<string>(
    guide?.stageKey ?? (choices[1] ?? choices[0])?.stage ?? "",
  );
  const [text, setText] = useState(guide?.questions.join("\n") ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, start] = useTransition();

  function save() {
    const questions = text.split("\n");
    if (!questions.some((q) => q.trim()) && !guide) {
      setErrors({ questions: "Write at least one question." });
      return;
    }
    start(async () => {
      const res = await saveGuideAction({ productCode, stageKey, questions });
      if (!res.ok) {
        const f = res.error.fields ?? {};
        setErrors({
          ...f,
          questions:
            f.questions ?? Object.entries(f).find(([k]) => k.startsWith("questions."))?.[1] ?? "",
        });
        return void notify.error(res.error.message);
      }
      notify.success(res.data ? "Guide saved" : "Guide removed");
      router.refresh();
      onDone(res.data ? `g:${res.data.id}` : null);
    });
  }

  const existing = !guide
    ? view.guides.find((g) => g.productCode === productCode && g.stageKey === stageKey)
    : null;

  return (
    <form
      aria-label={guide ? "Edit discovery guide" : "New discovery guide"}
      className="flex flex-col gap-1"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      {!guide && (
        <>
          <Select
            label="Product"
            value={productCode}
            onChange={(v) => {
              setProductCode(v);
              setErrors({});
            }}
            error={errors.productCode}
          >
            <option value="">Pick a product</option>
            {view.products.map((p) => (
              <option key={p.code} value={p.code}>
                {p.name}
              </option>
            ))}
          </Select>
          <Select label="Stage" value={stageKey} onChange={setStageKey} error={errors.stageKey}>
            {choices.map((s) => (
              <option key={s.stage} value={s.stage}>
                {s.name}
              </option>
            ))}
          </Select>
          {existing && (
            <p className="text-mute pt-2 pl-2 text-xs">
              This product already has a guide at this stage; saving replaces its questions.
            </p>
          )}
        </>
      )}
      <TextArea
        label="Questions, one a line"
        rows={8}
        value={text}
        onChange={(v) => {
          setText(v);
          setErrors({});
        }}
        error={errors.questions || undefined}
        help={guide ? "Clear every line and save to remove the guide." : undefined}
      />
      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={() => onDone(null)} disabled={busy}>
          Cancel
        </AppButton>
        <AppButton type="submit" loading={busy}>
          Save guide
        </AppButton>
      </DrawerActions>
    </form>
  );
}
