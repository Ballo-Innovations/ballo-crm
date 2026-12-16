"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Pencil, Plus, Search, Trash2 } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { useWord } from "@/components/industry/industry-provider";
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
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { saveKnowledgeAction } from "@/modules/knowledge/actions";
import {
  SHEET_SECTIONS,
  isSectionWritten,
  searchSheets,
  sheetProgress,
  sheetsSummary,
  type Faq,
  type SpecRow,
} from "@/modules/knowledge/service";
import type { ProductSheet, SheetsView } from "@/modules/knowledge/types";

const FIELD =
  "bg-soft focus:bg-card focus:border-ink rounded-[18px] border-[1.5px] border-transparent px-4 text-[15px] font-normal outline-none";

/**
 * How much of a sheet is written (page review): a small bar with a short label, not a black
 * pill on every row. The bar sits on the grey row, so its track is the card colour.
 */
function SheetMeter({ sheet }: { sheet: ProductSheet }) {
  const p = sheetProgress(sheet.completeness, false);
  return (
    <span className="flex items-center gap-2.5" data-sheet-progress={sheet.code}>
      <span
        aria-hidden
        className="bg-card h-1.5 w-16 shrink-0 overflow-hidden rounded-full lg:w-20"
      >
        <span
          className="bg-ink block h-full rounded-full"
          style={{ width: `${Math.round(p.share * 100)}%` }}
        />
      </span>
      <span className={cn("truncate text-[13px]", p.share === 0 && "text-mute")}>{p.label}</span>
    </span>
  );
}

function columnsFor(
  noun: string,
  canEdit: boolean,
  write: (code: string) => void,
): Column<ProductSheet>[] {
  return [
    {
      key: "name",
      header: noun,
      cell: (s) => (
        <span className="min-w-0 leading-tight">
          <span data-sheet-name className="block truncate">
            {s.name}
          </span>
          <span className="text-mute block truncate text-xs font-normal">{s.category}</span>
        </span>
      ),
    },
    { key: "written", header: "Sheet", cell: (s) => <SheetMeter sheet={s} /> },
    {
      key: "changed",
      header: "Last changed",
      lowPriority: true,
      cell: (s) => <Changed at={s.updatedAt} />,
    },
    ...(canEdit
      ? [
          {
            key: "next",
            header: "",
            // On a phone the card opens the sheet, where the same step is the first button.
            hideOnPhone: true,
            className: "w-px text-right",
            cell: (s: ProductSheet) => {
              const { action } = sheetProgress(s.completeness, true);
              return action ? (
                <AppButton
                  size="sm"
                  variant="secondary"
                  icon={Pencil}
                  data-write-sheet={s.code}
                  onClick={(e) => {
                    e.stopPropagation();
                    write(s.code);
                  }}
                >
                  {action}
                </AppButton>
              ) : null;
            },
          },
        ]
      : []),
  ];
}

/** When a sheet last changed, in the organisation's time zone; "Never" when it has not. */
function Changed({ at }: { at: Date | string | null }) {
  const fmt = useFormat();
  return <>{at ? fmt.date(at) : "Never"}</>;
}

/** The Product sheets page (E15-02): search, the list, and a sheet in the drawer. */
export function ProductSheets({ view }: { view: SheetsView | "error" }) {
  const router = useRouter();
  const fmt = useFormat();
  const params = useSearchParams();
  const [openId, setOpenId] = useOpenParam();
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(params.get("edit") === "1");

  const w = useWord();
  const hits = useMemo(
    () => (view === "error" || !query.trim() ? null : searchSheets(view.sheets, query)),
    [view, query],
  );

  if (view === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="The product sheets didn't load" onRetry={() => router.refresh()} />
      </section>
    );
  }
  const current = view.sheets.find((s) => s.code === openId) ?? null;
  const open = (code: string | null) => {
    setEditing(false);
    setOpenId(code);
  };
  /** "Write the rest": the sheet opens straight in the editor. */
  const write = (code: string) => {
    setEditing(true);
    setOpenId(code);
  };

  return (
    <DockedSplit>
      <section className="bg-card rounded-card flex min-w-0 flex-1 flex-col gap-3 p-4 md:p-[26px]">
        {view.sheets.length === 0 ? (
          <EmptyState
            title={`No ${w("product", { plural: true, lower: true })} yet`}
            text={`Sheets come from the catalogue. Once ${w("product", { plural: true, lower: true })} are added, each gets a sheet to fill in.`}
            actions={
              view.canEdit ? (
                <Link
                  href="/products?view=catalogue"
                  className="bg-ink text-shell inline-flex h-11 items-center rounded-full px-5 text-sm font-semibold"
                >
                  Go to the catalogue
                </Link>
              ) : null
            }
          />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-mute text-sm" data-sheets-summary>
                {sheetsSummary(view.sheets, {
                  one: w("product", { lower: true }),
                  many: w("product", { plural: true, lower: true }),
                })}
              </p>
              <label className="bg-soft focus-within:border-ink flex h-11 w-full items-center gap-2 rounded-full border-[1.5px] border-transparent px-4 sm:w-[320px]">
                <Search className="text-mute size-4 shrink-0" aria-hidden />
                <span className="sr-only">Search the sheets</span>
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search the sheets"
                  className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                />
              </label>
            </div>
            {hits ? (
              hits.length ? (
                <ul className="flex flex-col gap-1.5" aria-label="Search results">
                  {hits.map((h) => (
                    <li key={h.code}>
                      <button
                        type="button"
                        onClick={() => open(h.code)}
                        className="bg-soft hover:bg-line flex w-full flex-col gap-0.5 rounded-2xl px-3 py-2.5 text-left"
                        data-search-hit={h.code}
                      >
                        <span className="text-sm font-semibold">{h.name}</span>
                        <span className="text-mute text-xs">
                          {h.where}: {h.snippet}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-mute py-6 text-center text-sm" role="status">
                  No sheet mentions &ldquo;{query.trim()}&rdquo;.
                </p>
              )
            ) : (
              <DataTable
                label={`${w("product")} sheets`}
                rows={view.sheets}
                columns={columnsFor(w("product"), view.canEdit, write)}
                getRowId={(s) => s.code}
                openId={openId}
                onRowClick={(s) => open(s.code)}
                compact={!!openId}
              />
            )}
          </>
        )}
      </section>
      <DockedDrawer
        open={!!openId}
        onClose={() => open(null)}
        title={current?.name ?? `${w("product")} sheet`}
        subtitle={
          current ? `${current.category} · ${fmt.money(current.listPrice)} a year` : undefined
        }
      >
        {current ? (
          editing && view.canEdit ? (
            <SheetEditor
              key={`${current.code}-${current.updatedAt}`}
              sheet={current}
              onDone={(saved) => {
                setEditing(false);
                if (saved) router.refresh();
              }}
            />
          ) : (
            <SheetBody sheet={current} canEdit={view.canEdit} onEdit={() => setEditing(true)} />
          )
        ) : (
          openId && (
            <EmptyState
              title={`${w("product")} not available`}
              text="It may have been removed from the catalogue."
              actions={null}
            />
          )
        )}
      </DockedDrawer>
    </DockedSplit>
  );
}

/** The read-only sheet: every section, or an honest "Not written yet". */
export function SheetBody({
  sheet,
  canEdit,
  onEdit,
}: {
  sheet: ProductSheet;
  canEdit: boolean;
  onEdit: () => void;
}) {
  const fmt = useFormat();
  const { done, total, missing } = sheet.completeness;
  return (
    <div className="flex flex-col gap-4" data-sheet={sheet.code}>
      <div className="bg-soft flex flex-col gap-1 rounded-2xl px-3 py-2.5 text-sm">
        <span className="font-semibold" data-sheet-completeness>
          {done === 0 ? "Not written yet" : `${done} of ${total} sections written`}
        </span>
        {missing.length > 0 && done > 0 && (
          <span className="text-mute text-xs">Still to write: {missing.join(", ")}</span>
        )}
        {done === 0 && (
          <span className="text-mute text-xs">
            Nobody has written this sheet yet{canEdit ? "" : "; ask a manager to fill it in"}.
          </span>
        )}
        <span className="text-mute text-xs">
          {sheet.updatedAt
            ? `Last changed by ${sheet.updatedBy} on ${fmt.date(sheet.updatedAt)}`
            : "Never changed"}
        </span>
      </div>
      {canEdit && (
        <AppButton
          variant="secondary"
          size="sm"
          icon={Pencil}
          className="self-start"
          onClick={onEdit}
        >
          {sheetProgress(sheet.completeness, true).action ?? "Edit sheet"}
        </AppButton>
      )}
      {SHEET_SECTIONS.map((s) => (
        <section key={s.key} aria-labelledby={`sheet-${s.key}`} className="flex flex-col gap-1">
          <h3 id={`sheet-${s.key}`} className="text-[15px] font-semibold">
            {s.label}
          </h3>
          {!isSectionWritten(sheet, s.key) ? (
            <p className="text-mute text-sm italic">Not written yet</p>
          ) : s.key === "benefits" ? (
            <ul className="list-disc pl-5 text-sm">
              {sheet.benefits.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          ) : s.key === "specs" ? (
            <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3 gap-y-1 text-sm">
              {sheet.specs.map((r) => (
                <div key={r.name} className="contents">
                  <dt className="text-mute">{r.name}</dt>
                  <dd>{r.value}</dd>
                </div>
              ))}
            </dl>
          ) : s.key === "faqs" ? (
            <div className="flex flex-col gap-2">
              {sheet.faqs.map((f) => (
                <details key={f.question} className="bg-soft rounded-2xl px-3 py-2 text-sm">
                  <summary className="cursor-pointer font-medium">{f.question}</summary>
                  <p className="text-mute pt-1 whitespace-pre-line">{f.answer}</p>
                </details>
              ))}
            </div>
          ) : (
            <p className="text-sm whitespace-pre-line">{sheet[s.key as "summary"]}</p>
          )}
        </section>
      ))}
    </div>
  );
}

function SheetEditor({ sheet, onDone }: { sheet: ProductSheet; onDone: (saved: boolean) => void }) {
  const [summary, setSummary] = useState(sheet.summary);
  const [audience, setAudience] = useState(sheet.audience);
  const [sla, setSla] = useState(sheet.sla);
  const [prerequisites, setPrerequisites] = useState(sheet.prerequisites);
  const [availability, setAvailability] = useState(sheet.availability);
  const [benefits, setBenefits] = useState<string[]>(sheet.benefits.length ? sheet.benefits : [""]);
  const [specs, setSpecs] = useState<SpecRow[]>(
    sheet.specs.length ? sheet.specs : [{ name: "", value: "" }],
  );
  const [faqs, setFaqs] = useState<Faq[]>(
    sheet.faqs.length ? sheet.faqs : [{ question: "", answer: "" }],
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, start] = useTransition();

  function save() {
    start(async () => {
      const res = await saveKnowledgeAction(sheet.code, {
        summary,
        audience,
        benefits,
        specs,
        sla,
        prerequisites,
        availability,
        faqs,
      });
      if (!res.ok) {
        setErrors(res.error.fields ?? {});
        return void notify.error(res.error.message);
      }
      notify.success("Product sheet saved");
      onDone(true);
    });
  }

  const area = (label: string, key: string, value: string, set: (v: string) => void, rows = 3) => (
    <label className="flex flex-col gap-1.5 pt-3 text-[13px] font-semibold">
      <span className={cn("pl-2", errors[key] && "text-danger")}>{label}</span>
      <textarea
        rows={rows}
        value={value}
        onChange={(e) => set(e.target.value)}
        aria-invalid={errors[key] ? true : undefined}
        className={cn(FIELD, "resize-y py-3 leading-relaxed", errors[key] && "border-danger")}
      />
      {errors[key] && <span className="text-danger pl-2 text-xs font-normal">{errors[key]}</span>}
    </label>
  );

  return (
    <form
      aria-label="Edit product sheet"
      className="flex flex-col gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      noValidate
    >
      <p className="text-mute text-sm">
        Write only what is true; a section left blank shows as Not written yet.
      </p>
      {area("What it is", "summary", summary, setSummary, 4)}
      {area("Who it is for", "audience", audience, setAudience)}

      <fieldset className="flex flex-col gap-1 pt-3">
        <legend className="pl-2 text-[13px] font-semibold">Benefits</legend>
        {benefits.map((b, i) => (
          <div key={i} className="flex items-end gap-2">
            <PillField
              className="flex-1"
              label={`Benefit ${i + 1}`}
              value={b}
              maxLength={200}
              error={errors[`benefits.${i}`]}
              onChange={(e) =>
                setBenefits((bs) => bs.map((x, j) => (j === i ? e.target.value : x)))
              }
            />
            <RemoveButton
              label={`Remove benefit ${i + 1}`}
              onClick={() => setBenefits((bs) => bs.filter((_, j) => j !== i))}
            />
          </div>
        ))}
        <AddButton
          disabled={benefits.length >= 12}
          onClick={() => setBenefits((bs) => [...bs, ""])}
        >
          Add benefit
        </AddButton>
      </fieldset>

      <fieldset className="flex flex-col gap-1 pt-3">
        <legend className="pl-2 text-[13px] font-semibold">Technical specs</legend>
        {specs.map((r, i) => (
          <div key={i} className="flex items-end gap-2">
            <PillField
              className="flex-1"
              label={`Spec ${i + 1}`}
              value={r.name}
              maxLength={80}
              error={errors[`specs.${i}.name`]}
              onChange={(e) =>
                setSpecs((rs) => rs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
              }
            />
            <PillField
              className="flex-1"
              label={`Value ${i + 1}`}
              value={r.value}
              maxLength={300}
              error={errors[`specs.${i}.value`]}
              onChange={(e) =>
                setSpecs((rs) => rs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))
              }
            />
            <RemoveButton
              label={`Remove spec ${i + 1}`}
              onClick={() => setSpecs((rs) => rs.filter((_, j) => j !== i))}
            />
          </div>
        ))}
        <AddButton
          disabled={specs.length >= 30}
          onClick={() => setSpecs((rs) => [...rs, { name: "", value: "" }])}
        >
          Add spec
        </AddButton>
      </fieldset>

      {area("Service level", "sla", sla, setSla)}
      {area("Prerequisites", "prerequisites", prerequisites, setPrerequisites)}
      {area("Availability and coverage", "availability", availability, setAvailability)}

      <fieldset className="flex flex-col gap-1 pt-3">
        <legend className="pl-2 text-[13px] font-semibold">Common questions</legend>
        {faqs.map((f, i) => (
          <div key={i} className="bg-soft flex flex-col gap-1 rounded-2xl p-2">
            <div className="flex items-end gap-2">
              <PillField
                className="flex-1"
                label={`Question ${i + 1}`}
                value={f.question}
                maxLength={300}
                error={errors[`faqs.${i}.question`]}
                onChange={(e) =>
                  setFaqs((fs) =>
                    fs.map((x, j) => (j === i ? { ...x, question: e.target.value } : x)),
                  )
                }
              />
              <RemoveButton
                label={`Remove question ${i + 1}`}
                onClick={() => setFaqs((fs) => fs.filter((_, j) => j !== i))}
              />
            </div>
            <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
              <span className={cn("pl-2", errors[`faqs.${i}.answer`] && "text-danger")}>
                Answer {i + 1}
              </span>
              <textarea
                rows={2}
                maxLength={2000}
                value={f.answer}
                onChange={(e) =>
                  setFaqs((fs) =>
                    fs.map((x, j) => (j === i ? { ...x, answer: e.target.value } : x)),
                  )
                }
                aria-invalid={errors[`faqs.${i}.answer`] ? true : undefined}
                className={cn(
                  FIELD,
                  "bg-card resize-y py-2 leading-relaxed",
                  errors[`faqs.${i}.answer`] && "border-danger",
                )}
              />
              {errors[`faqs.${i}.answer`] && (
                <span className="text-danger pl-2 text-xs font-normal">
                  {errors[`faqs.${i}.answer`]}
                </span>
              )}
            </label>
          </div>
        ))}
        <AddButton
          disabled={faqs.length >= 30}
          onClick={() => setFaqs((fs) => [...fs, { question: "", answer: "" }])}
        >
          Add question
        </AddButton>
      </fieldset>

      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={() => onDone(false)} disabled={busy}>
          Cancel
        </AppButton>
        <AppButton type="submit" loading={busy}>
          Save sheet
        </AppButton>
      </DrawerActions>
    </form>
  );
}

function AddButton({
  children,
  disabled,
  onClick,
}: {
  children: React.ReactNode;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <AppButton
      size="sm"
      variant="tertiary"
      icon={Plus}
      className="mt-1 self-start"
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </AppButton>
  );
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="text-mute hover:bg-soft hover:text-ink mb-1 grid size-10 shrink-0 place-items-center rounded-full"
    >
      <Trash2 className="size-4" aria-hidden />
    </button>
  );
}
