"use client";

import { useRef, useState, useTransition } from "react";
import { Dialog } from "radix-ui";
import { Download, FileUp, Upload, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { useWord } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
import { cn } from "@/lib/utils";
import { importLeadsAction, previewLeadImportAction } from "@/modules/csv/actions";
import type { LeadImportPreview, LeadImportResult } from "@/modules/csv/types";

/** Rows the preview lists; the counts always cover the whole file. */
const PREVIEW_LIMIT = 100;
const MAX_BYTES = 2_000_000;

type Step =
  | { kind: "pick"; error?: string }
  | { kind: "preview"; name: string; csv: string; preview: LeadImportPreview; error?: string }
  | { kind: "done"; result: LeadImportResult };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** `?import=1` on /leads opens the dialog, so other pages can link straight to it. */
export const IMPORT_PARAM = "import";

/**
 * Import leads from a CSV: pick a file, check every row against the lead form's rules, then
 * import the valid rows. Rows with errors are listed with their line and skipped.
 */
export function ImportLeadsDialog({
  iconOnly = false,
  noTrigger = false,
}: {
  /** Just the icon, named on hover and to screen readers (phone toolbars). */
  iconOnly?: boolean;
  /** No button of its own: opened from a menu through the `?import=1` link. */
  noTrigger?: boolean;
} = {}) {
  const router = useRouter();
  const w = useWord();
  // The organisation's word for a lead ("enquiry" for a school), in the dialog's copy.
  const one = w("lead", { lower: true });
  const many = w("lead", { plural: true, lower: true });
  const count = (n: number) => `${n} ${n === 1 ? one : many}`;
  const params = useSearchParams();
  const pathname = usePathname();
  const linked = params.get(IMPORT_PARAM) === "1";
  const [opened, setOpened] = useState(false);
  const open = opened || linked;
  const [step, setStep] = useState<Step>({ kind: "pick" });
  const [busy, startBusy] = useTransition();
  const input = useRef<HTMLInputElement>(null);

  function change(next: boolean) {
    if (busy) return;
    setOpened(next);
    if (next) return;
    setStep({ kind: "pick" });
    if (linked) {
      // Closed: drop the link's parameter, so a reload or Back does not open it again.
      const rest = new URLSearchParams(params);
      rest.delete(IMPORT_PARAM);
      const qs = rest.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }
  }

  function choose(file: File | undefined) {
    if (!file) return;
    if (input.current) input.current.value = "";
    if (file.size > MAX_BYTES) {
      setStep({ kind: "pick", error: "That file is over 2 MB. Split it and import each part." });
      return;
    }
    startBusy(async () => {
      const csv = await file.text();
      const res = await previewLeadImportAction(csv);
      setStep(
        res.ok
          ? { kind: "preview", name: file.name, csv, preview: res.data }
          : { kind: "pick", error: res.error.message },
      );
    });
  }

  function confirm() {
    if (step.kind !== "preview") return;
    startBusy(async () => {
      const res = await importLeadsAction(step.csv);
      if (!res.ok) {
        setStep({ ...step, error: res.error.message });
        return;
      }
      notify.success(`${count(res.data.imported)} imported`);
      setStep({ kind: "done", result: res.data });
      router.refresh();
    });
  }

  return (
    <Dialog.Root open={open} onOpenChange={change}>
      {!noTrigger && (
        <Dialog.Trigger asChild>
          {iconOnly ? (
            <button
              type="button"
              aria-label="Import CSV"
              title="Import CSV"
              className="bg-soft hover:bg-line inline-flex size-10 shrink-0 items-center justify-center rounded-full transition-colors"
            >
              <Upload aria-hidden className="size-4" />
            </button>
          ) : (
            <AppButton variant="tertiary" icon={Upload} className="h-10">
              Import CSV
            </AppButton>
          )}
        </Dialog.Trigger>
      )}
      <Dialog.Portal>
        <Dialog.Overlay className="data-[state=open]:animate-in data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/30" />
        <Dialog.Content
          onEscapeKeyDown={(e) => busy && e.preventDefault()}
          onInteractOutside={(e) => busy && e.preventDefault()}
          className="bg-card text-ink data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.97] fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-24px)] w-[calc(100vw-24px)] max-w-[640px] -translate-x-1/2 -translate-y-1/2 flex-col rounded-[28px] p-6 shadow-[0_30px_80px_rgb(0_0_0/0.25)] duration-200"
        >
          <Dialog.Close
            aria-label="Close"
            disabled={busy}
            className="bg-soft hover:bg-line absolute top-4 right-4 grid size-9 place-items-center rounded-full transition-colors"
          >
            <X aria-hidden className="size-4" />
          </Dialog.Close>
          <Dialog.Title className="pr-10 text-xl font-semibold">{`Import ${many}`}</Dialog.Title>
          <Dialog.Description className="text-mute mt-1.5 pr-10 text-sm">
            {step.kind === "done"
              ? "The import is finished."
              : "A CSV with Company and Contact name columns, up to 2,000 rows."}
          </Dialog.Description>

          {step.kind === "pick" && (
            <div className="mt-5 flex flex-col gap-4">
              <label
                className={cn(
                  "border-line hover:bg-soft focus-within:ring-ink flex cursor-pointer flex-col items-center gap-2 rounded-[20px] border-[1.5px] border-dashed px-4 py-8 text-center transition-colors focus-within:ring-2",
                  busy && "pointer-events-none opacity-60",
                )}
              >
                <FileUp aria-hidden className="size-6" />
                <span className="font-semibold">
                  {busy ? "Checking the file..." : "Choose a CSV file"}
                </span>
                <span className="text-mute text-sm">Nothing is saved until you confirm.</span>
                <input
                  ref={input}
                  type="file"
                  accept=".csv,text/csv"
                  aria-label="CSV file"
                  className="sr-only"
                  disabled={busy}
                  onChange={(e) => choose(e.target.files?.[0])}
                />
              </label>
              {step.error && (
                <p role="alert" className="text-danger text-sm">
                  {step.error}
                </p>
              )}
              <a
                href="/api/v1/import/leads-template.csv"
                download
                className="inline-flex items-center gap-1.5 self-start text-sm font-semibold underline-offset-4 hover:underline"
              >
                <Download aria-hidden className="size-4" />
                Download the template
              </a>
            </div>
          )}

          {step.kind === "preview" && (
            <>
              <p className="mt-5 text-sm break-words" aria-live="polite">
                <span className="font-semibold">{step.name}</span>:{" "}
                {plural(step.preview.valid, "row")} ready to import
                {step.preview.invalid > 0 &&
                  `, ${plural(step.preview.invalid, "row")} with errors will be skipped`}
                .
                {(step.preview.duplicates ?? 0) > 0 &&
                  (step.preview.duplicates === 1
                    ? ` 1 row looks like ${/^[aeiou]/.test(one) ? "an" : "a"} ${one} you already have; check it below.`
                    : ` ${step.preview.duplicates} rows look like ${many} you already have; check them below.`)}
              </p>
              <div className="border-line mt-3 min-h-0 flex-1 overflow-auto rounded-[16px] border">
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">Rows in the file</caption>
                  <thead className="bg-soft sticky top-0">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-semibold">
                        Line
                      </th>
                      <th scope="col" className="px-3 py-2 font-semibold">
                        Company
                      </th>
                      <th scope="col" className="px-3 py-2 font-semibold">
                        Result
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {step.preview.rows.slice(0, PREVIEW_LIMIT).map((r) => (
                      <tr key={r.line} className="border-line border-t align-top">
                        <td className="text-mute px-3 py-2 tabular-nums">{r.line}</td>
                        <td className="px-3 py-2">
                          <div className="font-medium break-words">{r.values.company || "-"}</div>
                          <div className="text-mute break-words">{r.values.contactName}</div>
                        </td>
                        <td className="px-3 py-2">
                          {r.errors.length ? (
                            <ul className="text-danger">
                              {r.errors.map((e) => (
                                <li key={e}>{e}</li>
                              ))}
                            </ul>
                          ) : r.duplicateOf ? (
                            <span data-import-duplicate>Ready. Looks like {r.duplicateOf}</span>
                          ) : (
                            "Ready"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {step.preview.rows.length > PREVIEW_LIMIT && (
                  <p className="text-mute border-line border-t px-3 py-2 text-sm">
                    Showing the first {PREVIEW_LIMIT} of {step.preview.rows.length} rows.
                  </p>
                )}
              </div>
              {step.error && (
                <p role="alert" className="text-danger mt-3 text-sm">
                  {step.error}
                </p>
              )}
              <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
                <AppButton
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setStep({ kind: "pick" })}
                >
                  Choose another file
                </AppButton>
                <AppButton loading={busy} disabled={step.preview.valid === 0} onClick={confirm}>
                  {step.preview.valid === 0
                    ? "Nothing to import"
                    : `Import ${count(step.preview.valid)}`}
                </AppButton>
              </div>
            </>
          )}

          {step.kind === "done" && (
            <>
              <p className="mt-5 text-sm" aria-live="polite">
                Imported {count(step.result.imported)}.
                {step.result.skipped.length > 0 &&
                  ` Skipped ${plural(step.result.skipped.length, "row")}:`}
              </p>
              {step.result.skipped.length > 0 && (
                <ul className="text-mute mt-2 max-h-48 overflow-auto text-sm">
                  {step.result.skipped.slice(0, PREVIEW_LIMIT).map((s) => (
                    <li key={s.line}>
                      Line {s.line}: {s.errors.join("; ")}
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-6 flex justify-end">
                <Dialog.Close asChild>
                  <AppButton>Done</AppButton>
                </Dialog.Close>
              </div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
