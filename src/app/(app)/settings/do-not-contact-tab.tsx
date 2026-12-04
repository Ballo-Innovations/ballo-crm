"use client";

import { useRef, useState, useTransition } from "react";
import { Plus, Trash2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DataTable, type Column } from "@/components/shared/data-table";
import { EmptyState, ErrorState, GhostRows, LoaderPill } from "@/components/shared/page-states";
import { useFormat } from "@/components/shared/organisation-locale";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import {
  addDoNotContactAction,
  importDoNotContactAction,
  removeDoNotContactAction,
  setRetentionAction,
} from "@/modules/privacy/actions";
import { IMPORT_PROBLEM_TEXT } from "@/modules/privacy/service";
import {
  DNC_KIND_LABEL,
  type DncRow,
  type ImportProblem,
  type RetentionSetting,
} from "@/modules/privacy/types";

const ORIGIN_LABEL: Record<string, string> = {
  MANUAL: "Added",
  IMPORT: "Imported",
  STOP_REPLY: "Replied STOP",
};

const COLUMNS: Column<DncRow>[] = [
  {
    key: "value",
    header: "Entry",
    cell: (r) => (
      <span className="min-w-0 leading-tight">
        <span data-dnc-value className="block truncate font-mono text-[13px]">
          {r.value}
        </span>
        {r.reason && (
          <span className="text-mute block truncate text-xs font-normal">{r.reason}</span>
        )}
      </span>
    ),
  },
  { key: "kind", header: "Kind", cell: (r) => <Pill>{DNC_KIND_LABEL[r.kind]}</Pill> },
  {
    key: "origin",
    header: "How",
    lowPriority: true,
    cell: (r) => ORIGIN_LABEL[r.origin] ?? r.origin,
  },
  {
    key: "createdAt",
    header: "Since",
    lowPriority: true,
    cell: (r) => <Since at={r.createdAt} />,
  },
];

/** When an entry was added, in the organisation's time zone. */
function Since({ at }: { at: Date | string }) {
  return <>{useFormat().date(at)}</>;
}

/** Shown while the list loads. */
export function DoNotContactLoading() {
  return (
    <section
      aria-busy
      className="bg-card rounded-card flex flex-col items-start gap-4 p-4 md:p-[26px]"
    >
      <LoaderPill label="Loading the do-not-contact list" />
      <div className="w-full">
        <GhostRows count={5} />
      </div>
    </section>
  );
}

/**
 * Settings, Do not contact (E13-46, ADMIN only): people and companies the organisation must not
 * contact. The lead engine makes no lead for them and sends them nothing, and reps cannot
 * message them. Admins add, import and remove entries (each audited) and set how long lead data
 * is kept.
 */
export function DoNotContactTab({
  rows,
  retention,
}: {
  rows: DncRow[] | "error";
  retention: RetentionSetting[] | "error";
}) {
  const router = useRouter();
  const [removing, setRemoving] = useState<DncRow | null>(null);
  const [busy, start] = useTransition();

  if (rows === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState
          title="Couldn't load the do-not-contact list"
          onRetry={() => router.refresh()}
        />
      </section>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <section
        aria-labelledby="dnc-list"
        className="bg-card rounded-card flex min-w-0 flex-col gap-4 p-4 md:p-[26px]"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="dnc-list" className="text-lg font-semibold">
            Do not contact
          </h2>
          <p className="text-mute text-sm">
            {rows.length} {rows.length === 1 ? "entry" : "entries"}
          </p>
        </div>
        <p className="text-mute text-sm">
          No lead is made for anyone on this list and nothing is sent to them, by the lead engine or
          by a rep. Someone who replies STOP (or its Bemba or Nyanja form) is added at once.
        </p>
        <AddForm />
        {rows.length === 0 ? (
          <EmptyState
            title="Nobody on the list"
            text="Add an email, phone number, domain or channel id, or import a list."
            actions={null}
          />
        ) : (
          <DataTable
            label="Do-not-contact list"
            rows={rows}
            columns={COLUMNS}
            getRowId={(r) => r.id}
            rowActions={[{ label: "Remove", danger: true, onSelect: (r) => setRemoving(r) }]}
          />
        )}
      </section>

      <ImportForm />

      <RetentionForm retention={retention} />

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        destructive
        icon={Trash2}
        title={`Remove ${removing?.value ?? "this entry"}?`}
        description="They can then be contacted again, and new leads from them are made as usual."
        actionLabel="Remove"
        busyLabel="Removing"
        busy={busy}
        onConfirm={() => {
          if (!removing) return;
          start(async () => {
            const res = await removeDoNotContactAction(removing.id);
            if (res.ok) {
              notify.success("Removed from the list");
              router.refresh();
            } else notify.error(res.error.message);
            setRemoving(null);
          });
        }}
      />
    </div>
  );
}

function AddForm() {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    start(async () => {
      const res = await addDoNotContactAction(input);
      if (res.ok) {
        setErrors({});
        form.current?.reset();
        notify.success("Added to the list");
        router.refresh();
        return;
      }
      setErrors(res.error.fields ?? {});
      if (!res.error.fields) notify.error(res.error.message);
    });
  }

  return (
    <form
      ref={form}
      aria-label="Add to the do-not-contact list"
      onSubmit={submit}
      noValidate
      className="grid grid-cols-1 items-end gap-x-3 md:grid-cols-[160px_minmax(0,1fr)_minmax(0,1fr)_auto]"
    >
      <label className="flex flex-col gap-1.5 pt-[22px]">
        <span className="sr-only">Kind</span>
        <select
          name="kind"
          aria-label="Kind"
          defaultValue="EMAIL"
          className="bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none"
        >
          {Object.entries(DNC_KIND_LABEL).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <PillField name="value" label="Email, phone, domain or id" error={errors.value} />
      <PillField name="reason" label="Reason (optional)" error={errors.reason} />
      <AppButton type="submit" icon={Plus} loading={saving} className="mt-3 md:mt-0 md:mb-0">
        Add
      </AppButton>
    </form>
  );
}

function ImportForm() {
  const router = useRouter();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<ImportProblem[]>([]);
  const [saving, start] = useTransition();

  async function readFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 200_000) {
      setError("The file is too big. Import at most 2,000 lines at a time.");
      return;
    }
    setText(await file.text());
    setError(null);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      const res = await importDoNotContactAction(text);
      if (!res.ok) {
        setError(res.error.fields?.text ?? res.error.message);
        return;
      }
      setError(null);
      setProblems(res.data.problems);
      const { added, alreadyListed } = res.data;
      notify.success(
        `${added} added${alreadyListed ? `, ${alreadyListed} already on the list` : ""}`,
      );
      if (!res.data.problems.length) setText("");
      router.refresh();
    });
  }

  return (
    <section
      aria-labelledby="dnc-import"
      className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
    >
      <h2 id="dnc-import" className="text-lg font-semibold">
        Import a list
      </h2>
      <p className="text-mute text-sm">
        One entry a line: an email, phone number or domain, or <code>kind,value,reason</code> (for
        example <code>channel id,1234567890,asked by phone</code>). Paste it or choose a CSV file.
      </p>
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <label className="flex flex-col gap-1.5">
          <span className="text-[13px] font-semibold">List</span>
          <textarea
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
            rows={5}
            aria-invalid={!!error}
            aria-describedby={error ? "dnc-import-error" : undefined}
            className="bg-soft focus:border-ink focus:bg-card rounded-[20px] border-[1.5px] border-transparent px-[18px] py-3 font-mono text-[13px] outline-none"
          />
        </label>
        {error && (
          <p id="dnc-import-error" role="alert" className="text-danger text-sm">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <label className="bg-soft hover:bg-line inline-flex h-11 cursor-pointer items-center gap-2 rounded-full px-4 text-sm font-semibold">
            <Upload className="size-4" aria-hidden />
            Choose a CSV file
            <input
              type="file"
              accept=".csv,.txt,text/csv,text/plain"
              className="sr-only"
              onChange={(e) => void readFile(e.target.files?.[0])}
            />
          </label>
          <AppButton type="submit" loading={saving} disabled={!text.trim()}>
            Import
          </AppButton>
        </div>
        {problems.length > 0 && (
          <div role="status" className="flex flex-col gap-1 text-sm">
            <p className="font-semibold">
              {problems.length} {problems.length === 1 ? "line was" : "lines were"} not imported:
            </p>
            <ul className="text-mute list-disc space-y-0.5 pl-5">
              {problems.slice(0, 20).map((p) => (
                <li key={p.line}>
                  Line {p.line}: <span className="font-mono">{p.text}</span>.{" "}
                  {IMPORT_PROBLEM_TEXT[p.reason] ?? p.reason}
                </li>
              ))}
            </ul>
          </div>
        )}
      </form>
    </section>
  );
}

function RetentionForm({ retention }: { retention: RetentionSetting[] | "error" }) {
  const router = useRouter();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();

  if (retention === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't load the retention periods" onRetry={() => router.refresh()} />
      </section>
    );
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    start(async () => {
      const res = await setRetentionAction(input);
      if (res.ok) {
        setErrors({});
        notify.success("Retention periods saved");
        router.refresh();
        return;
      }
      setErrors(res.error.fields ?? {});
      if (!res.error.fields) notify.error(res.error.message);
    });
  }

  return (
    <section
      aria-labelledby="dnc-retention"
      className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
    >
      <h2 id="dnc-retention" className="text-lg font-semibold">
        How long lead data is kept
      </h2>
      <p className="text-mute text-sm">
        The nightly job deletes these after the number of days you choose. Each has its limits.
      </p>
      <form
        aria-label="Retention periods"
        onSubmit={submit}
        noValidate
        className="grid grid-cols-1 gap-x-4 md:grid-cols-2"
      >
        {retention.map((r) => (
          <PillField
            key={r.kind}
            name={r.kind}
            label={`${r.label}, days`}
            type="number"
            inputMode="numeric"
            min={r.minDays}
            max={r.maxDays}
            defaultValue={String(r.days)}
            help={`${r.minDays} to ${r.maxDays} days; ${r.defaultDays} by default.`}
            error={errors[r.kind]}
          />
        ))}
        <div className="mt-4 md:col-span-2">
          <AppButton type="submit" loading={saving}>
            Save periods
          </AppButton>
        </div>
      </form>
    </section>
  );
}
