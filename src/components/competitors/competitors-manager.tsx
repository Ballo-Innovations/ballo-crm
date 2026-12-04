"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { DataTable, type Column } from "@/components/shared/data-table";
import {
  DockedDrawer,
  DockedSplit,
  DrawerActions,
  useOpenParam,
} from "@/components/shared/docked-drawer";
import { EmptyState, ErrorState } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { cn } from "@/lib/utils";
import {
  createCompetitorAction,
  setCompetitorActiveAction,
  updateCompetitorAction,
} from "@/modules/competitors/actions";
import type { Battlecard } from "@/modules/competitors/types";

const FIELD =
  "bg-soft focus:bg-card focus:border-ink rounded-[18px] border-[1.5px] border-transparent px-4 text-[15px] font-normal outline-none";

const COLUMNS: Column<Battlecard>[] = [
  {
    key: "name",
    header: "Competitor",
    cell: (c) => (
      <span data-competitor-name className="block truncate">
        {c.name}
      </span>
    ),
  },
  { key: "deals", header: "Open deals", numeric: true, cell: (c) => c.openDeals },
  {
    key: "status",
    header: "Status",
    lowPriority: true,
    cell: (c) => <Pill strong={c.active}>{c.active ? "Active" : "Retired"}</Pill>,
  },
];

const SECTIONS = [
  { key: "strengths", label: "Their strengths" },
  { key: "weaknesses", label: "Their weaknesses" },
  { key: "positioning", label: "How we win against them" },
  { key: "questions", label: "Questions to ask the buyer" },
] as const;

/** The Competitors page (E15-07): the list, and a battlecard in the drawer. */
export function CompetitorsManager({
  competitors,
  canEdit,
}: {
  competitors: Battlecard[] | "error";
  canEdit: boolean;
}) {
  const router = useRouter();
  const [openId, setOpenId] = useOpenParam();
  if (competitors === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="The competitors didn't load" onRetry={() => router.refresh()} />
      </section>
    );
  }
  const current = competitors.find((c) => c.id === openId) ?? null;
  return (
    <DockedSplit>
      <section className="bg-card rounded-card min-w-0 flex-1 p-4 md:p-[26px]">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-mute max-w-[60ch] text-sm">
            Who you meet in deals, and how to win against them. Reps name competitors on a deal and
            read the card there.
          </p>
          {canEdit && (
            <AppButton variant="hero" icon={Plus} onClick={() => setOpenId("new")}>
              Add competitor
            </AppButton>
          )}
        </div>
        {competitors.length === 0 ? (
          <EmptyState
            title="No competitors yet"
            text={
              canEdit
                ? "Add the companies you meet in deals, with their strengths, weaknesses and how to win against them."
                : "A manager adds the companies you meet in deals here, with how to win against them."
            }
            actions={
              canEdit ? (
                <AppButton onClick={() => setOpenId("new")}>Add competitor</AppButton>
              ) : null
            }
          />
        ) : (
          <DataTable
            label="Competitors"
            rows={competitors}
            columns={COLUMNS}
            getRowId={(c) => c.id}
            openId={openId}
            onRowClick={(c) => setOpenId(c.id)}
            compact={!!openId}
          />
        )}
      </section>
      <DockedDrawer
        open={!!openId}
        onClose={() => setOpenId(null)}
        title={openId === "new" ? "New competitor" : (current?.name ?? "Competitor")}
        subtitle={current ? (current.active ? "Active" : "Retired") : undefined}
      >
        {openId === "new" && canEdit ? (
          <CompetitorForm key="new" competitor={null} onDone={(id) => setOpenId(id)} />
        ) : current ? (
          canEdit ? (
            <CompetitorForm
              key={`${current.id}-${current.updatedAt}`}
              competitor={current}
              onDone={() => setOpenId(null)}
            />
          ) : (
            <dl className="flex flex-col gap-3 text-sm">
              {SECTIONS.map((s) => (
                <div key={s.key}>
                  <dt className="text-[15px] font-semibold">{s.label}</dt>
                  <dd className="whitespace-pre-line">
                    {current[s.key] || <span className="text-mute italic">Not written yet</span>}
                  </dd>
                </div>
              ))}
            </dl>
          )
        ) : (
          openId && (
            <EmptyState
              title="Competitor not available"
              text="It may have been removed."
              actions={null}
            />
          )
        )}
      </DockedDrawer>
    </DockedSplit>
  );
}

function CompetitorForm({
  competitor,
  onDone,
}: {
  competitor: Battlecard | null;
  onDone: (id: string | null) => void;
}) {
  const router = useRouter();
  const [values, setValues] = useState({
    name: competitor?.name ?? "",
    strengths: competitor?.strengths ?? "",
    weaknesses: competitor?.weaknesses ?? "",
    positioning: competitor?.positioning ?? "",
    questions: competitor?.questions ?? "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, start] = useTransition();

  function save() {
    start(async () => {
      const res = competitor
        ? await updateCompetitorAction(competitor.id, values)
        : await createCompetitorAction(values);
      if (!res.ok) {
        setErrors(res.error.fields ?? {});
        return void notify.error(res.error.message);
      }
      notify.success(competitor ? "Battlecard saved" : `${res.data.name} added`);
      router.refresh();
      onDone(competitor ? null : res.data.id);
    });
  }

  function toggle() {
    if (!competitor) return;
    start(async () => {
      const res = await setCompetitorActiveAction(competitor.id, !competitor.active);
      if (!res.ok) return void notify.error(res.error.message);
      notify.success(
        competitor.active ? `${competitor.name} retired` : `${competitor.name} restored`,
      );
      router.refresh();
    });
  }

  return (
    <form
      aria-label={competitor ? "Edit competitor" : "New competitor"}
      className="flex flex-col gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      noValidate
    >
      <PillField
        label="Name"
        value={values.name}
        maxLength={80}
        error={errors.name}
        onChange={(e) => {
          setValues((v) => ({ ...v, name: e.target.value }));
          setErrors({});
        }}
      />
      {SECTIONS.map((s) => (
        <label key={s.key} className="flex flex-col gap-1.5 pt-3 text-[13px] font-semibold">
          <span className={cn("pl-2", errors[s.key] && "text-danger")}>{s.label}</span>
          <textarea
            rows={3}
            maxLength={2000}
            value={values[s.key]}
            onChange={(e) => setValues((v) => ({ ...v, [s.key]: e.target.value }))}
            className={cn(FIELD, "resize-y py-3 leading-relaxed", errors[s.key] && "border-danger")}
          />
        </label>
      ))}
      {competitor && (
        <div className="pt-3">
          <AppButton type="button" size="sm" variant="tertiary" onClick={toggle} disabled={busy}>
            {competitor.active ? "Retire competitor" : "Restore competitor"}
          </AppButton>
          <p className="text-mute pt-1 text-xs">
            {competitor.active
              ? "A retired competitor is no longer offered on deals; deals that name it keep it."
              : "Restored, it is offered on deals again."}
          </p>
        </div>
      )}
      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={() => onDone(null)} disabled={busy}>
          Cancel
        </AppButton>
        <AppButton type="submit" loading={busy}>
          {competitor ? "Save battlecard" : "Add competitor"}
        </AppButton>
      </DrawerActions>
    </form>
  );
}
