"use client";

import { useRef, useState, useTransition } from "react";
import { Info } from "lucide-react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import {
  newRowId,
  SectorEditor,
  sectorFieldErrors,
  type SectorDraft,
  type SectorErrors,
} from "@/components/sectors/sector-editor";
import { AppButton } from "@/components/shared/app-button";
import { ErrorState, GhostRows, LoaderPill } from "@/components/shared/page-states";
import { saveSectorsAction } from "@/modules/sectors/actions";
import type { SectorSetting } from "@/modules/sectors/types";

const FIX_TOAST = "sector-settings-errors";

const toDrafts = (sectors: SectorSetting[]): SectorDraft[] =>
  sectors.map((s) => ({ id: newRowId(), ...s }));

/** What is compared to tell whether anything changed (ids are local, so they are left out). */
const fingerprint = (rows: SectorDraft[]) =>
  JSON.stringify(rows.map(({ key, name, archived }) => [key, name.trim(), archived]));

/**
 * Settings, Sectors (E12-15, ADMIN only): the organisation's own list of sectors, used by
 * accounts, leads, the sales index and every sector filter. Rename, reorder, add, archive, and
 * delete one that nothing uses.
 */
export function SectorsTab({ sectors }: { sectors: SectorSetting[] | "error" }) {
  const router = useRouter();
  if (sectors === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState
          title="Couldn't load the sectors"
          text="The server didn't respond. Your sectors are safe: try again in a moment."
          onRetry={() => router.refresh()}
        />
      </section>
    );
  }
  return <SectorsForm sectors={sectors} />;
}

function SectorsForm({ sectors }: { sectors: SectorSetting[] }) {
  const router = useRouter();
  const section = useRef<HTMLElement>(null);
  const [saved, setSaved] = useState(() => toDrafts(sectors));
  const [rows, setRows] = useState(saved);
  const [errors, setErrors] = useState<SectorErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, start] = useTransition();
  const dirty = fingerprint(rows) !== fingerprint(saved);

  const change = (next: SectorDraft[]) => {
    // A message stays until its own row changes.
    const before = new Map(rows.map((r) => [r.id, r.name]));
    setErrors((all) =>
      Object.fromEntries(
        Object.entries(all).filter(([k]) => {
          const id = k.split(".")[0]!;
          return next.some((r) => r.id === id && before.get(id) === r.name);
        }),
      ),
    );
    setRows(next);
    setFormError(null);
    notify.dismiss(FIX_TOAST);
  };

  const discard = () => {
    setRows(saved);
    setErrors({});
    setFormError(null);
    notify.dismiss(FIX_TOAST);
  };

  const save = () =>
    start(async () => {
      const sent = rows;
      const res = await saveSectorsAction(
        sent.map(({ key, name, archived }) => ({ key, name, archived })),
      );
      if (res.ok) {
        const fresh = toDrafts(res.data);
        setSaved(fresh);
        setRows(fresh);
        setErrors({});
        setFormError(null);
        notify.dismiss(FIX_TOAST);
        notify.success("Sectors saved");
        router.refresh();
        return;
      }
      const refused = sectorFieldErrors(res.error.fields, sent);
      setErrors(refused.fields);
      if (Object.keys(refused.fields).length) {
        setFormError(refused.form);
        notify.error("Fix the highlighted fields", { id: FIX_TOAST });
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
      aria-labelledby="sectors-heading"
      className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
    >
      <div>
        <h2 id="sectors-heading" className="text-lg font-semibold">
          Sectors
        </h2>
        <p className="text-mute mt-1 max-w-[720px] text-sm leading-normal">
          The industries you sell into. Every account and lead has one, and the sales index, the
          sector pages and the filters on every list use this list, in this order. Renaming a sector
          changes it everywhere; archive one you no longer use to stop offering it.
        </p>
      </div>
      {formError && (
        <p
          role="alert"
          className="bg-danger/10 text-danger flex items-start gap-2 rounded-2xl px-4 py-3 text-sm font-medium"
        >
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          {formError}
        </p>
      )}
      <SectorEditor rows={rows} errors={errors} onChange={change} disabled={saving} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-mute text-sm" aria-live="polite">
          {dirty ? "You have unsaved changes." : "No unsaved changes."}
        </p>
        <div className="flex flex-wrap gap-2.5">
          <AppButton variant="secondary" onClick={discard} disabled={!dirty || saving}>
            Discard changes
          </AppButton>
          <AppButton onClick={save} disabled={!dirty} loading={saving}>
            Save sectors
          </AppButton>
        </div>
      </div>
    </section>
  );
}

/** While the sectors are read: the card with placeholder rows. */
export function SectorsLoading() {
  return (
    <section
      aria-busy
      className="bg-card rounded-card flex flex-col items-start gap-4 p-4 md:p-[26px]"
    >
      <LoaderPill label="Loading sectors" />
      <div className="w-full">
        <GhostRows count={8} />
      </div>
    </section>
  );
}
