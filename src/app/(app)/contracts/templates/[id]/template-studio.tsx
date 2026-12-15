"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { ArrowLeft, Check, Eye, Pencil, Plus, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { useWord } from "@/components/industry/industry-provider";
import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { saveTemplateAction } from "@/modules/contracts/actions";
import {
  blocksToMarkdown,
  extractMergeFields,
  fieldDef,
  fieldUseCounts,
  markdownBlocks,
  renderContract,
} from "@/modules/contracts/service";
import {
  MERGE_FIELD_DEFS,
  REQUIRED_TEMPLATE_FIELDS,
  type TemplateDetail,
  type TemplateVersion,
} from "@/modules/contracts/types";

import {
  Sheet,
  SheetBlocks,
  SheetEditor,
  readInline,
  tokenInline,
  type SheetEditorHandle,
} from "../../contract-sheet";

/** Sample values for the preview. */
const SAMPLE: Record<string, string> = {
  accountName: "Kafue Logistics",
  accountCity: "Lusaka",
  sector: "Logistics",
  services: "Dedicated Internet, Colocation",
  annualValue: "480000",
  startDate: "2027-01-01",
  endDate: "2027-12-31",
  termMonths: "12",
  paymentTerms: "30 days from invoice",
  uptime: "99.9%",
  responseHours: "4",
  customerSignatory: "Mutale Banda",
  customerTitle: "Chief Operating Officer",
};

const STARTER =
  "# Service Agreement\n\nBetween {{accountName}} and us, for {{services}}.\n\n## Term\n\nFrom {{startDate}} to {{endDate}}.\n\n## Fees\n\n{{annualValue}} a year, payable {{paymentTerms}}.";

const REQUIRED = REQUIRED_TEMPLATE_FIELDS as readonly string[];
const STANDARD = Object.keys(MERGE_FIELD_DEFS);
const flat = (body: string) => blocksToMarkdown(markdownBlocks(body));

/** "Support desk" -> "supportDesk": a field name the template text can carry. */
function fieldName(label: string): string {
  const words = label
    .replace(/[^A-Za-z0-9 ]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const name = words
    .map((w, i) => (i ? w[0]!.toUpperCase() + w.slice(1) : w[0]!.toLowerCase() + w.slice(1)))
    .join("");
  return /^[A-Za-z]/.test(name) ? name.slice(0, 40) : "";
}

const CARD = "bg-card rounded-[24px] p-5";

/** The template studio (design T1). */
export function TemplateStudio({ template }: { template: TemplateDetail | null }) {
  const router = useRouter();
  const fmt = useFormat();
  const w = useWord();
  const many = w("contract", { plural: true, lower: true });
  const one = w("contract", { lower: true });
  const editor = useRef<SheetEditorHandle>(null);
  const [busy, start] = useTransition();
  const [saved, setSaved] = useState({
    name: template?.name ?? "",
    body: flat(template?.body ?? STARTER),
    version: template?.version ?? 0,
  });
  const [name, setName] = useState(saved.name);
  const [body, setBody] = useState(saved.body);
  // A new key loads a different text into the editor (a restored version).
  const [loaded, setLoaded] = useState({ key: 0, body: saved.body });
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [viewing, setViewing] = useState<TemplateVersion | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [custom, setCustom] = useState("");

  const counts = useMemo(() => fieldUseCounts(body), [body]);
  const used = useMemo(() => extractMergeFields(body), [body]);
  const missing = REQUIRED.filter((f) => !used.includes(f));
  const textChanged = body !== saved.body;
  const dirty = !template || textChanged || name.trim() !== saved.name;
  const tooShort = body.trim().length < 20;
  const nextVersion = saved.version + 1;
  const chips = [...STANDARD, ...used.filter((f) => !STANDARD.includes(f))];
  const preview = useMemo(() => {
    const sample = Object.fromEntries(used.map((f) => [f, SAMPLE[f] ?? fieldDef(f).label]));
    return renderContract(body, sample, fmt.currency).text;
  }, [body, used, fmt.currency]);

  // Typed text is lost on a reload or a closed tab: ask first.
  const unsaved = template ? dirty : body !== saved.body || !!name.trim();
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  function insert(field: string) {
    if (mode !== "edit" || viewing) {
      setMode("edit");
      setViewing(null);
      return void notify.info("Click in the text where the field goes, then pick it");
    }
    if (!editor.current?.insertField(field)) {
      notify.info("Click in the text where the field goes, then pick it");
    }
  }

  function addCustom(e: React.FormEvent) {
    e.preventDefault();
    const f = fieldName(custom);
    if (!f) return void notify.error("Name the field with letters, for example Support desk");
    if (editor.current?.insertField(f)) setCustom("");
    else notify.info("Click in the text where the field goes, then add it");
  }

  function save() {
    if (name.trim().length < 2) {
      setNameError("Name the template.");
      return;
    }
    start(async () => {
      const res = await saveTemplateAction(template?.id ?? null, { name, body });
      if (!res.ok) {
        if (res.error.fields?.name) setNameError(res.error.fields.name);
        return void notify.error(res.error.message);
      }
      if (!template) {
        notify.success("Template added");
        router.replace(`/contracts/templates/${res.data}`);
        return;
      }
      notify.success(textChanged ? `Saved as version ${nextVersion}` : "Name saved");
      setSaved({
        name: name.trim(),
        body,
        version: textChanged ? nextVersion : saved.version,
      });
      router.refresh();
    });
  }

  function restore(v: TemplateVersion) {
    if (!v.body) return;
    const text = flat(v.body);
    setBody(text);
    setLoaded((cur) => ({ key: cur.key + 1, body: text }));
    setViewing(null);
    setMode("edit");
    notify.success(`Version ${v.version} loaded. Save to make it the current text.`);
  }

  const saveLabel = !template
    ? "Add template"
    : textChanged || !dirty
      ? `Save as version ${nextVersion}`
      : "Save name";

  return (
    <div className="flex flex-col gap-[22px]">
      <Link
        href="/contracts/templates"
        className="text-mute hover:text-ink -mb-2 inline-flex items-center gap-1.5 self-start text-[13px] font-semibold"
      >
        <ArrowLeft className="size-4" aria-hidden /> Templates
      </Link>

      <div className="flex flex-wrap items-end justify-between gap-x-5 gap-y-3.5">
        <div className="min-w-0 flex-1 basis-[300px]">
          <input
            aria-label="Template name"
            aria-invalid={nameError ? true : undefined}
            value={name}
            maxLength={80}
            placeholder="Name this template"
            onChange={(e) => {
              setName(e.target.value);
              setNameError(null);
            }}
            className={cn(
              "placeholder:text-mute hover:border-bar2 focus:border-ink w-full border-b-2 border-transparent bg-transparent pb-0.5 text-2xl font-bold tracking-[-0.015em] text-ellipsis outline-none md:text-[30px]",
              nameError && "border-danger",
            )}
          />
          <p className={cn("mt-1.5 text-[13px]", nameError ? "text-danger" : "text-mute")}>
            {nameError ??
              (template
                ? `Version ${saved.version} · ${used.length} fields · used by ${template.contracts} ${template.contracts === 1 ? one : many}`
                : `A new template · ${used.length} fields`)}
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 md:w-auto">
          <span data-studio-state>
            <Pill strong={dirty && !!template}>
              {!template ? "Not saved yet" : dirty ? "Unsaved changes" : "All changes saved"}
            </Pill>
          </span>
          <div role="tablist" aria-label="View" className="bg-card flex rounded-full p-1">
            {(
              [
                { v: "edit", label: "Edit", icon: Pencil },
                { v: "preview", label: "Preview", icon: Eye },
              ] as const
            ).map((t) => (
              <button
                key={t.v}
                type="button"
                role="tab"
                aria-selected={mode === t.v && !viewing}
                onClick={() => {
                  setViewing(null);
                  setMode(t.v);
                }}
                className={cn(
                  "flex h-[34px] items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold",
                  mode === t.v && !viewing ? "bg-ink text-shell" : "hover:bg-soft",
                )}
              >
                <t.icon className="size-3.5" aria-hidden /> {t.label}
              </button>
            ))}
          </div>
          <AppButton
            variant="hero"
            icon={Check}
            loading={busy}
            disabled={!dirty || missing.length > 0 || tooShort}
            className="ml-auto md:ml-0"
            onClick={save}
          >
            {busy ? "Saving…" : saveLabel}
          </AppButton>
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-[22px] xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="contents xl:sticky xl:top-0 xl:order-last xl:flex xl:flex-col xl:gap-3.5">
          <section
            aria-label="Fields"
            className={cn(
              CARD,
              "sticky -top-4 z-[3] order-first px-4 py-3.5 shadow-[0_8px_28px_rgb(20_20_18/0.08)] md:-top-[22px] xl:static xl:order-none xl:p-5 xl:shadow-none",
            )}
          >
            <h2 className="mb-2.5 text-base font-semibold xl:mb-1">Fields</h2>
            <p className="text-mute mb-3 hidden text-[13px] leading-normal xl:block">
              Each {one} fills these in. Click in the text, then pick a field to put it there.
            </p>
            <div className="-mx-4 flex [scrollbar-width:none] gap-1.5 overflow-x-auto px-4 xl:mx-0 xl:flex-wrap xl:overflow-visible xl:px-0">
              {chips.map((f) => {
                const n = counts[f] ?? 0;
                return (
                  <button
                    key={f}
                    type="button"
                    data-field-chip={f}
                    // Keep the caret in the text while the chip is clicked.
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => insert(f)}
                    className={cn(
                      "inline-flex h-[34px] shrink-0 items-center gap-2 rounded-full pr-1.5 pl-[13px] text-[13px] font-semibold",
                      n ? "bg-ink text-shell" : "bg-soft hover:bg-line",
                    )}
                  >
                    {fieldDef(f).label}
                    {REQUIRED.includes(f) && (
                      <i className="text-[10px] font-bold tracking-[0.06em] uppercase not-italic opacity-60">
                        Required
                      </i>
                    )}
                    <span
                      aria-label={`used ${n} ${n === 1 ? "time" : "times"}`}
                      className="bg-card text-ink grid h-[22px] min-w-[22px] place-items-center rounded-full text-xs tabular-nums"
                    >
                      {n}
                    </span>
                  </button>
                );
              })}
            </div>
            <form onSubmit={addCustom} className="mt-3 hidden gap-1.5 xl:flex">
              <input
                aria-label="A field of your own"
                value={custom}
                maxLength={40}
                placeholder="A field of your own"
                onChange={(e) => setCustom(e.target.value)}
                className="bg-soft focus:border-ink focus:bg-card h-[34px] min-w-0 flex-1 rounded-full border-[1.5px] border-transparent px-3.5 text-[13px] outline-none"
              />
              <AppButton
                type="submit"
                variant="tertiary"
                size="sm"
                icon={Plus}
                disabled={!custom.trim()}
                onMouseDown={(e) => e.preventDefault()}
              >
                Add
              </AppButton>
            </form>
            {missing.length > 0 && (
              <p role="alert" className="text-danger mt-3 flex items-start gap-2 text-[13px]">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  Add {missing.map((f) => fieldDef(f).label.toLowerCase()).join(", ")}: they set
                  each {one}&apos;s value and dates.
                </span>
              </p>
            )}
          </section>

          {template && (
            <section aria-label="Versions" className={cn(CARD, "order-last xl:order-none")}>
              <h2 className="mb-3 text-base font-semibold">Versions</h2>
              <ol className="flex flex-col">
                {textChanged && (
                  <VersionRow
                    badge={`v${nextVersion}`}
                    kind="new"
                    title="Your changes"
                    note="Not saved yet"
                  />
                )}
                {template.versions.map((v) => {
                  const current = v.version === saved.version;
                  // After a save the list still holds the old rows until the page refreshes.
                  if (v.version > saved.version) return null;
                  return (
                    <VersionRow
                      key={v.version}
                      badge={`v${v.version}`}
                      kind={current ? "current" : "old"}
                      title={current ? "Current" : `Version ${v.version}`}
                      note={`${fmt.date(v.at)}${v.by ? ` · ${v.by}` : ""}`}
                      action={
                        !current && v.body ? (
                          <AppButton
                            variant="tertiary"
                            size="sm"
                            aria-pressed={viewing?.version === v.version}
                            onClick={() => {
                              setViewing(viewing?.version === v.version ? null : v);
                              // The version opens at the top of the page: bring it into view.
                              document.getElementById("main")?.scrollTo({ top: 0 });
                            }}
                          >
                            {viewing?.version === v.version ? "Close" : "View"}
                          </AppButton>
                        ) : undefined
                      }
                    />
                  );
                })}
              </ol>
              <p className="text-mute mt-3 text-xs leading-normal">
                {template.contracts
                  ? `${template.contracts} ${template.contracts === 1 ? `${one} keeps` : `${many} keep`} the text they were made with.`
                  : `No ${many} use this template yet.`}
              </p>
            </section>
          )}
        </div>

        <div className="mx-auto w-full max-w-[820px] min-w-0">
          {viewing && (
            <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-mute min-w-0 flex-1 basis-60 text-[13px]">
                  <b className="text-ink font-semibold">Version {viewing.version}</b>, saved{" "}
                  {fmt.date(viewing.at)}
                  {viewing.by ? ` by ${viewing.by}` : ""}. Read only.
                </p>
                <div className="flex gap-2">
                  <AppButton variant="secondary" size="sm" onClick={() => setViewing(null)}>
                    Back to editing
                  </AppButton>
                  <AppButton size="sm" onClick={() => restore(viewing)}>
                    Use this text
                  </AppButton>
                </div>
              </div>
              <Sheet aria-label={`Version ${viewing.version}`}>
                <SheetBlocks body={viewing.body ?? ""} inline={tokenInline} />
              </Sheet>
            </>
          )}
          {!viewing && mode === "preview" && (
            <>
              <p className="text-mute mb-3 text-center text-[13px]">
                How a {one} reads, with sample values.
              </p>
              <Sheet aria-label="Preview with sample values">
                <SheetBlocks body={preview} inline={readInline} />
              </Sheet>
            </>
          )}
          {/* The editor stays mounted under a preview or an old version, so its text survives. */}
          <div className={cn((viewing || mode !== "edit") && "hidden")}>
            <Sheet aria-label="Template text" data-template-text>
              <SheetEditor
                key={loaded.key}
                ref={editor}
                initialBody={loaded.body}
                onChange={setBody}
              />
            </Sheet>
            <p className="text-mute mt-3.5 text-center text-xs">
              Type on the page. Enter starts a new paragraph; the dark pills are fields.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function VersionRow({
  badge,
  kind,
  title,
  note,
  action,
}: {
  badge: string;
  kind: "new" | "current" | "old";
  title: string;
  note: string;
  action?: React.ReactNode;
}) {
  return (
    <li className="border-line flex items-center gap-3 border-b py-2.5 text-[13px] first:pt-0 last:border-0 last:pb-0">
      <span
        aria-hidden
        className={cn(
          "grid size-[34px] shrink-0 place-items-center rounded-full text-xs font-bold",
          kind === "current"
            ? "bg-signal text-signal-fg"
            : kind === "new"
              ? "border-bar2 text-mute border-[1.5px] border-dashed"
              : "bg-soft",
        )}
      >
        {badge}
      </span>
      <div className="min-w-0 flex-1">
        <b className="block text-sm font-semibold">{title}</b>
        <small className="text-mute text-xs">{note}</small>
      </div>
      {action}
    </li>
  );
}
