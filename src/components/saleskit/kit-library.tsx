"use client";

// The Kit library under Pipeline (page review, 16 Dec 2026, option C): where the people who
// keep the sales kit see what each deal's Sales kit tab will find, fill the gaps (a dashed cell
// in the coverage grid), and keep the battlecards, the playbook (objection answers and
// discovery questions) and the materials. Items open in a modal; `?section=` and `?open=` keep
// the place in the URL, so the old /competitors, /playbook and /materials links still land.

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  BookOpen,
  Building2,
  Check,
  ChevronDown,
  Copy,
  Eye,
  Layers,
  ListChecks,
  Pencil,
  Plus,
  RotateCcw,
  Swords,
  Tag,
  Upload,
  X,
} from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { useWord } from "@/components/industry/industry-provider";
import { useStageConfig } from "@/components/pipeline/stage-settings";
import { useSectors } from "@/components/sectors/sectors-provider";
import { AppButton } from "@/components/shared/app-button";
import { DockedDrawer } from "@/components/shared/docked-drawer";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { useFormat } from "@/components/shared/organisation-locale";
import { EmptyState, ErrorState, NoResults } from "@/components/shared/page-states";
import { SectionHeader } from "@/components/shell/section-header";
import { cn } from "@/lib/utils";
import { resolveGapAction } from "@/modules/answers/actions";
import { setCompetitorActiveAction } from "@/modules/competitors/actions";
import { withArticle } from "@/modules/industry/service";
import { setMaterialRetiredAction } from "@/modules/materials/actions";
import { KIND_LABEL } from "@/modules/materials/service";
import type { MaterialRow } from "@/modules/materials/types";
import { openStages, stageName } from "@/modules/pipeline/service";
import {
  createObjectionAction,
  deleteObjectionAction,
  saveGuideAction,
} from "@/modules/playbook/actions";
import { matchObjections } from "@/modules/playbook/service";
import type { GuideView, ObjectionView } from "@/modules/playbook/types";
import { getBattlecardAction } from "@/modules/saleskit/actions";
import {
  battlecardText,
  coverageByProduct,
  coverageBySector,
  gapSource,
  kitOpenParam,
} from "@/modules/saleskit/service";
import type {
  BattlecardDeal,
  KitBattlecard,
  KitLibrary,
  KitOpen,
  KitSection,
} from "@/modules/saleskit/types";
import { sectorName } from "@/modules/sectors/service";

import { AnswerForm, BattlecardForm, GuideForm, MaterialForm } from "./kit-forms";
import {
  CardButton,
  KindIcon,
  KitMenu,
  KitMenuItem,
  KitMenuSeparator,
  KitPick,
  KitSearch,
  MoreButton,
  Seg,
  copyText,
  useEscape,
} from "./kit-ui";
import {
  AnswerRow,
  AnswerView,
  BattlecardBody,
  BattlecardView,
  GuidePanel,
  MaterialListRow,
  MaterialView,
  WinLine,
  materialMeta,
} from "./kit-views";

type View =
  | { k: "bc"; id: string }
  | { k: "bcEdit"; id: string | null }
  | { k: "ans"; id: string }
  | {
      k: "ansEdit";
      id: string | null;
      preset?: { text?: string; productCode?: string | null; sector?: string | null };
      gapId?: string;
    }
  | { k: "guide"; id: string }
  | { k: "guideEdit"; id: string | null; productCode?: string; stageKey?: string }
  | { k: "mat"; id: string }
  | { k: "matEdit"; id: string | null; preset?: { productCodes?: string[]; sector?: string | null } }
  | { k: "list"; what: "ans" | "mat"; by: "product" | "sector"; key: string | null };

type Open = (view: View) => void;

/** The views a `?open=` link opens, when the user may see them. */
function fromOpen(open: KitOpen | null, lib: KitLibrary): View[] {
  if (!open) return [];
  if (open.kind === "new") {
    if (open.item === "bc") return lib.can.editBattlecards ? [{ k: "bcEdit", id: null }] : [];
    if (open.item === "ans") return lib.can.editPlaybook ? [{ k: "ansEdit", id: null }] : [];
    if (open.item === "guide") return lib.can.editPlaybook ? [{ k: "guideEdit", id: null }] : [];
    return lib.can.editMaterials ? [{ k: "matEdit", id: null }] : [];
  }
  const { kind, id } = open;
  if (kind === "bc") return lib.competitorsOn ? [{ k: "bc", id }] : [];
  if (kind === "ans") return [{ k: "ans", id }];
  if (kind === "guide") return [{ k: "guide", id }];
  return [{ k: "mat", id }];
}

/** The `?open=` value of the first view, when it is one a link can open. */
function toParam(v: View | undefined): string | null {
  if (!v) return null;
  switch (v.k) {
    case "bc":
    case "ans":
    case "guide":
    case "mat":
      return kitOpenParam({ kind: v.k, id: v.id });
    case "bcEdit":
      return v.id ? null : kitOpenParam({ kind: "new", item: "bc" });
    case "ansEdit":
      return v.id || v.gapId || v.preset ? null : kitOpenParam({ kind: "new", item: "ans" });
    case "guideEdit":
      return v.id || v.productCode ? null : kitOpenParam({ kind: "new", item: "guide" });
    case "matEdit":
      return v.id || v.preset ? null : kitOpenParam({ kind: "new", item: "mat" });
    default:
      return null;
  }
}

/** Keeps `?section=` and `?open=` in step without asking the server for the page again. */
function writeUrl(section: KitSection, open: string | null) {
  const url = new URL(window.location.href);
  if (section === "coverage") url.searchParams.delete("section");
  else url.searchParams.set("section", section);
  if (open) url.searchParams.set("open", open);
  else url.searchParams.delete("open");
  url.searchParams.delete("product");
  window.history.replaceState(null, "", url);
}

const CARD = "bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]";

export function KitLibraryView({
  library,
  section: initialSection,
  open: initialOpen,
  product,
}: {
  library: KitLibrary | "error";
  section: KitSection;
  open: KitOpen | null;
  /** A product to start the playbook or materials on, from an old ?product= link. */
  product: string | null;
}) {
  const router = useRouter();
  const [section, setSection] = useState<KitSection>(initialSection);
  const [stack, setStack] = useState<View[]>(() =>
    library === "error" ? [] : fromOpen(initialOpen, library),
  );
  const topParam = toParam(stack[0]);
  useEffect(() => writeUrl(section, topParam), [section, topParam]);

  const openTop = useCallback((v: View) => setStack([v]), []);
  const push = useCallback((v: View) => setStack((s) => [...s, v]), []);
  const back = useCallback(() => setStack((s) => s.slice(0, -1)), []);
  const close = useCallback(() => setStack([]), []);
  useEscape(stack.length > 1, back);

  if (library === "error") {
    return (
      <>
        <SectionHeader />
        <section className={CARD}>
          <ErrorState
            title="We could not load the kit library"
            text="This is usually a dropped connection. Nothing you saved is lost."
            onRetry={() => router.refresh()}
          />
        </section>
      </>
    );
  }
  const lib = library;
  const empty =
    !lib.objections.length && !lib.guides.length && !lib.materials.length && !lib.battlecards.length;
  const refresh = () => router.refresh();
  /** After a save: back to the view it came from, or closed. */
  const done = () => {
    setStack((s) => (s.length > 1 ? s.slice(0, -1) : []));
    refresh();
  };

  return (
    <>
      <SectionHeader actions={empty ? null : <AddToKit lib={lib} onOpen={openTop} />} />
      <SectionNav lib={lib} value={section} onChange={setSection} />
      {section === "coverage" && (
        <CoverageSection lib={lib} empty={empty} onOpen={openTop} onRefresh={refresh} />
      )}
      {section === "battlecards" && lib.competitorsOn && (
        <BattlecardsSection lib={lib} onOpen={openTop} onRefresh={refresh} />
      )}
      {section === "playbook" && (
        <PlaybookSection lib={lib} product={product} onOpen={openTop} onRefresh={refresh} />
      )}
      {section === "materials" && (
        <MaterialsSection lib={lib} product={product} onOpen={openTop} onRefresh={refresh} />
      )}
      <KitModal
        lib={lib}
        stack={stack}
        onPush={push}
        onBack={back}
        onClose={close}
        onDone={done}
        onRefresh={refresh}
      />
    </>
  );
}

/** "Add to the kit": the page's one strong button, a menu of what can be added. */
function AddToKit({ lib, onOpen, inline = false }: { lib: KitLibrary; onOpen: Open; inline?: boolean }) {
  const { can } = lib;
  if (!can.editBattlecards && !can.editPlaybook && !can.editMaterials) return null;
  return (
    <KitMenu
      wide
      align={inline ? "start" : "end"}
      trigger={
        <AppButton variant="hero" icon={Plus} aria-label="Add to the kit" className="max-sm:pr-1.5">
          <span className="max-sm:sr-only">Add to the kit</span>
        </AppButton>
      }
    >
      {can.editBattlecards && (
        <KitMenuItem
          icon={Swords}
          hint="How to win against a competitor"
          onSelect={() => onOpen({ k: "bcEdit", id: null })}
        >
          Battlecard
        </KitMenuItem>
      )}
      {can.editPlaybook && (
        <>
          <KitMenuItem
            icon={BookOpen}
            hint="What to say when a buyer pushes back"
            onSelect={() => onOpen({ k: "ansEdit", id: null })}
          >
            Answer
          </KitMenuItem>
          <KitMenuItem
            icon={ListChecks}
            hint="What to ask at each stage"
            onSelect={() => onOpen({ k: "guideEdit", id: null })}
          >
            Discovery questions
          </KitMenuItem>
        </>
      )}
      {can.editMaterials && (
        <KitMenuItem
          icon={Upload}
          hint="A case study, datasheet or presentation"
          onSelect={() => onOpen({ k: "matEdit", id: null })}
        >
          Material
        </KitMenuItem>
      )}
    </KitMenu>
  );
}

function SectionNav({
  lib,
  value,
  onChange,
}: {
  lib: KitLibrary;
  value: KitSection;
  onChange: (s: KitSection) => void;
}) {
  const sections: { key: KitSection; label: string; count?: number }[] = [
    { key: "coverage", label: "Coverage" },
    ...(lib.competitorsOn
      ? [
          {
            key: "battlecards" as const,
            label: "Battlecards",
            count: lib.battlecards.filter((c) => c.active).length,
          },
        ]
      : []),
    { key: "playbook", label: "Playbook", count: lib.objections.length + lib.guides.length },
    { key: "materials", label: "Materials", count: lib.materials.filter((m) => !m.retired).length },
  ];
  return (
    <div className="sm:bg-card sm:rounded-card shrink-0 overflow-hidden">
      <nav aria-label="Kit library sections" className="hidden gap-6 overflow-x-auto px-6 sm:flex">
        {sections.map((s) => (
          <button
            key={s.key}
            type="button"
            aria-current={value === s.key ? "page" : undefined}
            onClick={() => onChange(s.key)}
            className={cn(
              "inline-flex items-center gap-2 border-b-2 pt-4 pb-3.5 text-[15px] whitespace-nowrap transition-colors",
              value === s.key
                ? "border-ink text-ink font-semibold"
                : "text-mute hover:text-ink border-transparent",
            )}
          >
            {s.label}
            {s.count !== undefined && (
              <span className="bg-soft text-ink rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums">
                {s.count}
              </span>
            )}
          </button>
        ))}
      </nav>
      <div className="relative sm:hidden">
        <select
          aria-label="Kit library section"
          value={value}
          onChange={(e) => onChange(e.target.value as KitSection)}
          className="bg-card focus-visible:ring-ink h-[50px] w-full appearance-none rounded-full pr-12 pl-5 text-[15px] outline-none focus-visible:ring-2"
        >
          {sections.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
              {s.count !== undefined ? ` (${s.count})` : ""}
            </option>
          ))}
        </select>
        <ChevronDown
          aria-hidden
          className="text-ink pointer-events-none absolute top-1/2 right-5 size-[18px] -translate-y-1/2"
        />
      </div>
    </div>
  );
}

function CardHead({
  title,
  text,
  children,
}: {
  title: string;
  text?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start gap-3">
      <div className="min-w-0 flex-[1_1_240px]">
        <h2 className="text-[17px] font-semibold">{title}</h2>
        {text && <p className="text-mute text-sm">{text}</p>}
      </div>
      {children}
    </div>
  );
}

/** A count that opens what it counts, or a dashed "Add" where there is none (a gap). */
function CoverCell({
  n,
  one,
  many,
  name,
  onOpen,
  onAdd,
}: {
  n: number;
  one: string;
  many: string;
  name: string;
  onOpen: () => void;
  onAdd: (() => void) | null;
}) {
  if (n) {
    return (
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${n} ${n === 1 ? one : many} for ${name}`}
        className="bg-card inline-flex h-[34px] items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold whitespace-nowrap transition-shadow hover:shadow-[inset_0_0_0_1.5px_var(--ink)]"
      >
        {n} {n === 1 ? one : many}
      </button>
    );
  }
  if (!onAdd) return <span className="text-mute text-[13px]">None yet</span>;
  return (
    <button
      type="button"
      onClick={onAdd}
      aria-label={`No ${many} for ${name} yet. Add one`}
      className="text-mute border-bar2 hover:border-ink hover:text-ink inline-flex h-[34px] items-center gap-1.5 rounded-full border-[1.5px] border-dashed px-3 text-[13px] font-semibold whitespace-nowrap transition-colors"
    >
      <Plus aria-hidden className="size-3.5" />
      Add
    </button>
  );
}

function Cell({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span className={cn("flex min-w-0 flex-wrap items-center gap-2", className)}>
      <span className="text-mute min-w-[74px] text-xs font-semibold xl:sr-only">{label}</span>
      {children}
    </span>
  );
}

const COLS_P = "xl:grid-cols-[minmax(180px,1.4fr)_140px_minmax(190px,1fr)_140px_110px]";
const COLS_S = "xl:grid-cols-[minmax(180px,1.4fr)_160px_160px_120px]";

function CoverageSection({
  lib,
  empty,
  onOpen,
  onRefresh,
}: {
  lib: KitLibrary;
  empty: boolean;
  onOpen: Open;
  onRefresh: () => void;
}) {
  const w = useWord();
  const { options, names } = useSectors();
  const stages = openStages(useStageConfig());
  const [by, setBy] = useState<"product" | "sector">("product");
  const deals = w("deal", { plural: true, lower: true });
  const product = w("product", { lower: true });
  const sector = w("sector", { lower: true });
  const editAns = lib.can.editPlaybook;
  const editMat = lib.can.editMaterials;

  const gaps = lib.can.answerGaps ? <GapsCard lib={lib} onOpen={onOpen} onRefresh={onRefresh} /> : null;
  if (empty) {
    const canAdd = lib.can.editBattlecards || lib.can.editPlaybook || lib.can.editMaterials;
    return (
      <>
        <section className={CARD}>
          <EmptyState
            title="Your sales kit is empty"
            text={
              canAdd
                ? `Add the answers your best people give${lib.competitorsOn && lib.can.editBattlecards ? ", a battlecard for the competitor you meet most" : ""} and the materials buyers ask for. The questions people already asked are a good place to start.`
                : "The people who keep the kit have not added anything yet. Answers, discovery questions and materials show here, and in each deal, once they do."
            }
            actions={canAdd ? <AddToKit lib={lib} onOpen={onOpen} inline /> : null}
          />
        </section>
        {gaps}
      </>
    );
  }

  const rowsP = coverageByProduct({
    products: lib.products,
    stages: stages.map((s) => s.stage),
    objections: lib.objections,
    guides: lib.guides,
    materials: lib.materials,
    openDeals: lib.openDeals,
  });
  const rowsS = coverageBySector({
    sectors: options,
    objections: lib.objections,
    materials: lib.materials,
    openDeals: lib.openDeals,
  });

  return (
    <>
      <section className={CARD} aria-labelledby="kit-coverage-h">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-[1_1_280px]">
            <h2 id="kit-coverage-h" className="text-[17px] font-semibold">
              Coverage
            </h2>
            <p className="text-mute text-sm">
              What everyone finds in each {w("deal", { lower: true })}&apos;s Sales kit tab. A
              dashed cell is a gap: click it to fill it.
            </p>
          </div>
          <Seg
            label="Group by"
            value={by}
            onChange={setBy}
            options={[
              { value: "product", label: `By ${product}` },
              { value: "sector", label: `By ${sector}` },
            ]}
          />
        </div>
        {by === "product" ? (
          <div className="flex flex-col gap-2">
            <div
              aria-hidden
              className={cn(
                "text-mute hidden gap-3 pr-4 pb-1 pl-[18px] text-[12.5px] xl:grid",
                COLS_P,
              )}
            >
              <span>{w("product")}</span>
              <span>Answers</span>
              <span>Discovery questions</span>
              <span>Materials</span>
              <span className="text-right">Open {deals}</span>
            </div>
            {rowsP.map((r) => {
              const name = r.name ?? `Not tied to ${withArticle(product)}`;
              return (
                <div
                  key={r.code ?? "none"}
                  role="group"
                  aria-label={name}
                  className={cn(
                    "bg-soft grid grid-cols-1 items-center gap-x-3 gap-y-2 rounded-2xl py-2.5 pr-4 pl-[18px] sm:grid-cols-2 xl:min-h-[58px]",
                    COLS_P,
                  )}
                >
                  <span className="text-[14.5px] font-semibold sm:col-span-2 xl:col-span-1">
                    {name}
                  </span>
                  <Cell label="Answers">
                    <CoverCell
                      n={r.answers}
                      one="answer"
                      many="answers"
                      name={name}
                      onOpen={() => onOpen({ k: "list", what: "ans", by: "product", key: r.code })}
                      onAdd={
                        editAns
                          ? () => onOpen({ k: "ansEdit", id: null, preset: { productCode: r.code } })
                          : null
                      }
                    />
                  </Cell>
                  <Cell label="Discovery">
                    {r.code === null ? (
                      <span className="text-mute text-[13px]">Not used</span>
                    ) : (
                      <span className="flex flex-wrap gap-1.5">
                        {r.guides.map((g) => {
                          const sn = stageName(stages, g.stage);
                          return g.guideId ? (
                            <button
                              key={g.stage}
                              type="button"
                              title={`${sn}: ${g.questions} ${g.questions === 1 ? "question" : "questions"}`}
                              aria-label={`${name} at ${sn}: ${g.questions} ${g.questions === 1 ? "question" : "questions"}`}
                              onClick={() => onOpen({ k: "guide", id: g.guideId! })}
                              className="bg-ink text-shell grid size-[30px] place-items-center rounded-full text-[11px] font-bold hover:outline-2 hover:outline-offset-1"
                            >
                              {sn.charAt(0).toUpperCase()}
                            </button>
                          ) : editAns ? (
                            <button
                              key={g.stage}
                              type="button"
                              title={`${sn}: none yet`}
                              aria-label={`No questions for ${name} at ${sn} yet. Add some`}
                              onClick={() =>
                                onOpen({
                                  k: "guideEdit",
                                  id: null,
                                  productCode: r.code!,
                                  stageKey: g.stage,
                                })
                              }
                              className="text-mute border-bar2 hover:border-ink hover:text-ink grid size-[30px] place-items-center rounded-full border-[1.5px] border-dashed text-[11px] font-bold"
                            >
                              {sn.charAt(0).toUpperCase()}
                            </button>
                          ) : (
                            <span
                              key={g.stage}
                              role="img"
                              title={`${sn}: none yet`}
                              aria-label={`No questions for ${name} at ${sn} yet`}
                              className="text-mute border-bar2 grid size-[30px] place-items-center rounded-full border-[1.5px] border-dashed text-[11px] font-bold"
                            >
                              {sn.charAt(0).toUpperCase()}
                            </span>
                          );
                        })}
                      </span>
                    )}
                  </Cell>
                  <Cell label="Materials">
                    <CoverCell
                      n={r.materials}
                      one="material"
                      many="materials"
                      name={name}
                      onOpen={() => onOpen({ k: "list", what: "mat", by: "product", key: r.code })}
                      onAdd={
                        editMat
                          ? () =>
                              onOpen({
                                k: "matEdit",
                                id: null,
                                preset: { productCodes: r.code ? [r.code] : [] },
                              })
                          : null
                      }
                    />
                  </Cell>
                  <Cell label={`Open ${deals}`} className="xl:justify-end">
                    <span className="text-sm font-semibold tabular-nums">{r.openDeals}</span>
                  </Cell>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <div
              aria-hidden
              className={cn(
                "text-mute hidden gap-3 pr-4 pb-1 pl-[18px] text-[12.5px] xl:grid",
                COLS_S,
              )}
            >
              <span>{w("sector")}</span>
              <span>Answers</span>
              <span>Materials</span>
              <span className="text-right">Open {deals}</span>
            </div>
            {rowsS.map((r) => {
              const name = r.sector ? sectorName(names, r.sector) : `Any ${sector}`;
              return (
                <div
                  key={r.sector ?? "any"}
                  role="group"
                  aria-label={name}
                  className={cn(
                    "bg-soft grid grid-cols-1 items-center gap-x-3 gap-y-2 rounded-2xl py-2.5 pr-4 pl-[18px] sm:grid-cols-2 xl:min-h-[58px]",
                    COLS_S,
                  )}
                >
                  <span className="text-[14.5px] font-semibold sm:col-span-2 xl:col-span-1">
                    {name}
                  </span>
                  <Cell label="Answers">
                    <CoverCell
                      n={r.answers}
                      one="answer"
                      many="answers"
                      name={name}
                      onOpen={() => onOpen({ k: "list", what: "ans", by: "sector", key: r.sector })}
                      onAdd={
                        editAns
                          ? () => onOpen({ k: "ansEdit", id: null, preset: { sector: r.sector } })
                          : null
                      }
                    />
                  </Cell>
                  <Cell label="Materials">
                    <CoverCell
                      n={r.materials}
                      one="material"
                      many="materials"
                      name={name}
                      onOpen={() => onOpen({ k: "list", what: "mat", by: "sector", key: r.sector })}
                      onAdd={
                        editMat
                          ? () => onOpen({ k: "matEdit", id: null, preset: { sector: r.sector } })
                          : null
                      }
                    />
                  </Cell>
                  <Cell label={`Open ${deals}`} className="xl:justify-end">
                    <span className="text-sm font-semibold tabular-nums">{r.openDeals}</span>
                  </Cell>
                </div>
              );
            })}
          </div>
        )}
      </section>
      {(lib.competitorsOn || gaps) && (
        <div className="grid gap-4 lg:grid-cols-2 [&>*]:h-full">
          {lib.competitorsOn && <BattlecardsCard lib={lib} onOpen={onOpen} onRefresh={onRefresh} />}
          {gaps}
        </div>
      )}
    </>
  );
}

/** Retires or restores a battlecard, with Undo. */
function setCardActive(card: { id: string; name: string }, active: boolean, onRefresh: () => void) {
  void setCompetitorActiveAction(card.id, active).then((res) => {
    if (!res.ok) return void notify.error(res.error.message);
    notify.undoable(active ? `${card.name} restored` : `${card.name} retired`, () =>
      void setCompetitorActiveAction(card.id, !active).then(onRefresh),
    );
    onRefresh();
  });
}

/** Retires a material or offers it again, with Undo. */
function setMaterialRetired(m: MaterialRow, retired: boolean, onRefresh: () => void) {
  void setMaterialRetiredAction(m.id, retired).then((res) => {
    if (!res.ok) return void notify.error(res.error.message);
    notify.undoable(retired ? `${m.title} retired` : `${m.title} offered again`, () =>
      void setMaterialRetiredAction(m.id, !retired).then(onRefresh),
    );
    onRefresh();
  });
}

/** Deletes an answer, with Undo (it comes back as a new answer with the same words). */
function deleteAnswer(o: ObjectionView, onRefresh: () => void, after?: () => void) {
  void deleteObjectionAction(o.id).then((res) => {
    if (!res.ok) return void notify.error(res.error.message);
    notify.undoable("Answer deleted", () =>
      void createObjectionAction({
        text: o.text,
        answer: o.answer,
        productCode: o.productCode,
        sector: o.sector,
      }).then(onRefresh),
    );
    after?.();
    onRefresh();
  });
}

function BattlecardMenu({
  card,
  canEdit,
  onOpen,
  onRefresh,
}: {
  card: KitBattlecard;
  canEdit: boolean;
  onOpen: Open;
  onRefresh: () => void;
}) {
  return (
    <KitMenu trigger={<MoreButton label={`More for ${card.name}`} />}>
      <KitMenuItem icon={Eye} onSelect={() => onOpen({ k: "bc", id: card.id })}>
        Open battlecard
      </KitMenuItem>
      {canEdit && (
        <KitMenuItem icon={Pencil} onSelect={() => onOpen({ k: "bcEdit", id: card.id })}>
          Edit
        </KitMenuItem>
      )}
      <KitMenuItem icon={Copy} onSelect={() => copyText(battlecardText(card), "Battlecard copied")}>
        Copy as text
      </KitMenuItem>
      {canEdit && (
        <>
          <KitMenuSeparator />
          {card.active ? (
            <KitMenuItem icon={X} onSelect={() => setCardActive(card, false, onRefresh)}>
              Retire
            </KitMenuItem>
          ) : (
            <KitMenuItem icon={RotateCcw} onSelect={() => setCardActive(card, true, onRefresh)}>
              Restore
            </KitMenuItem>
          )}
        </>
      )}
    </KitMenu>
  );
}

/** The coverage page's short list of battlecards. */
function BattlecardsCard({
  lib,
  onOpen,
  onRefresh,
}: {
  lib: KitLibrary;
  onOpen: Open;
  onRefresh: () => void;
}) {
  const w = useWord();
  const fmt = useFormat();
  const active = lib.battlecards.filter((c) => c.active);
  const retired = lib.battlecards.filter((c) => !c.active);
  const canEdit = lib.can.editBattlecards;
  return (
    <section className={CARD} aria-labelledby="kit-bc-h">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-[1_1_200px]">
          <h2 id="kit-bc-h" className="text-[17px] font-semibold">
            Battlecards
          </h2>
          <p className="text-mute text-sm">
            Shown in {withArticle(w("deal", { lower: true }))} once the competitor is named.
          </p>
        </div>
        {canEdit && (
          <AppButton
            size="sm"
            variant="tertiary"
            icon={Plus}
            onClick={() => onOpen({ k: "bcEdit", id: null })}
          >
            Add
          </AppButton>
        )}
      </div>
      {active.length === 0 ? (
        <p className="text-mute text-sm">
          No battlecards yet. Write one for the competitor you meet most.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {active.map((c) => (
            <li
              key={c.id}
              className="bg-soft hover:bg-line relative flex min-h-[60px] items-center gap-3 rounded-2xl py-2.5 pr-2.5 pl-3.5 transition-colors has-[[data-row-main]:focus-visible]:outline-2 has-[[data-row-main]:focus-visible]:outline-offset-[3px]"
            >
              <EntityAvatar name={c.name} size={40} className="bg-card" />
              <span className="min-w-0 flex-1">
                <button
                  type="button"
                  data-row-main=""
                  onClick={() => onOpen({ k: "bc", id: c.id })}
                  className="text-left text-[14.5px] font-semibold outline-none after:absolute after:inset-0 after:rounded-2xl after:content-['']"
                >
                  {c.name}
                </button>
                <small className="text-mute block text-xs">
                  In {c.openDeals}{" "}
                  {c.openDeals === 1
                    ? w("deal", { lower: true })
                    : w("deal", { plural: true, lower: true })}{" "}
                  · {c.record.met ? `won ${c.record.won} of ${c.record.met}` : "no record yet"} ·
                  updated {fmt.date(c.updatedAt, { year: true })}
                </small>
              </span>
              <span className="relative z-[1]">
                <BattlecardMenu card={c} canEdit={canEdit} onOpen={onOpen} onRefresh={onRefresh} />
              </span>
            </li>
          ))}
        </ul>
      )}
      {retired.length > 0 && (
        <p className="text-mute pl-1 text-[13px]">
          Retired:{" "}
          {retired.map((c, i) => (
            <span key={c.id}>
              {i > 0 && ", "}
              {c.name}
              {canEdit && (
                <>
                  {" "}
                  <button
                    type="button"
                    onClick={() => setCardActive(c, true, onRefresh)}
                    className="text-ink font-semibold underline underline-offset-2"
                    aria-label={`Restore ${c.name}`}
                  >
                    Restore
                  </button>
                </>
              )}
            </span>
          ))}
        </p>
      )}
    </section>
  );
}

/** "Asked but not answered": questions the kit could not answer (KnowledgeGap). */
function GapsCard({
  lib,
  onOpen,
  onRefresh,
}: {
  lib: KitLibrary;
  onOpen: Open;
  onRefresh: () => void;
}) {
  const fmt = useFormat();
  const [busy, setBusy] = useState<string | null>(null);

  async function markAnswered(id: string) {
    setBusy(id);
    const res = await resolveGapAction(id).catch(() => null);
    setBusy(null);
    if (!res?.ok) return void notify.error(res?.error.message ?? "That didn't save. Try again.");
    notify.success("Marked as answered");
    onRefresh();
  }

  return (
    <section className={CARD} aria-labelledby="kit-gaps-h">
      <CardHead
        title="Asked but not answered"
        text="Questions Brutus and the team could not answer from the kit. Write the answer once and everyone has it."
      />
      {lib.gaps.length === 0 ? (
        <p className="text-mute text-sm">
          Nothing waiting. When someone asks a question the kit cannot answer, it shows here.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {lib.gaps.map((g) => (
            <li key={g.id} className="bg-soft flex flex-col gap-2.5 rounded-2xl py-3 pr-3.5 pl-4">
              <span className="min-w-0 text-sm">
                <b className="block font-semibold">“{g.question}”</b>
                <small className="text-mute mt-0.5 block text-[12.5px]">
                  {g.timesAsked > 1
                    ? `Asked ${g.timesAsked} times, last on ${fmt.date(g.lastAskedAt, { year: true })}`
                    : `Asked on ${fmt.date(g.lastAskedAt, { year: true })}`}{" "}
                  · {g.askedBy ?? "Someone"} {gapSource(g.channel)}
                </small>
              </span>
              <span className="flex flex-wrap gap-1.5">
                <CardButton
                  icon={Pencil}
                  onClick={() =>
                    onOpen({
                      k: "ansEdit",
                      id: null,
                      gapId: g.id,
                      preset: { text: g.question, productCode: g.productCode },
                    })
                  }
                >
                  Write an answer
                </CardButton>
                <AppButton
                  size="sm"
                  variant="ghost"
                  icon={Check}
                  loading={busy === g.id}
                  onClick={() => void markAnswered(g.id)}
                >
                  Mark answered
                </AppButton>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Every word must appear somewhere in the text. */
function matches(query: string, text: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = text.toLowerCase();
  return words.every((x) => hay.includes(x));
}

function BattlecardsSection({
  lib,
  onOpen,
  onRefresh,
}: {
  lib: KitLibrary;
  onOpen: Open;
  onRefresh: () => void;
}) {
  const w = useWord();
  const fmt = useFormat();
  const [q, setQ] = useState("");
  const [show, setShow] = useState<"active" | "retired">("active");
  const active = lib.battlecards.filter((c) => c.active);
  const retired = lib.battlecards.filter((c) => !c.active);
  const pool = show === "retired" ? retired : active;
  const list = pool.filter(
    (c) =>
      !q.trim() ||
      matches(q, [c.name, c.positioning, c.strengths, c.weaknesses, c.questions].join(" ")),
  );
  const canEdit = lib.can.editBattlecards;

  if (!lib.battlecards.length) {
    return (
      <section className={CARD}>
        <EmptyState
          title="No battlecards yet"
          text="A battlecard tells everyone how to win against one competitor: where they are strong, where they are weak and what to ask the buyer. Start with the one you meet most often."
          actions={
            canEdit ? (
              <AppButton
                variant="tertiary"
                icon={Plus}
                onClick={() => onOpen({ k: "bcEdit", id: null })}
              >
                Add battlecard
              </AppButton>
            ) : null
          }
        />
      </section>
    );
  }

  return (
    <section className={CARD} aria-label="Battlecards">
      <div className="flex flex-wrap items-center gap-2.5">
        <KitSearch
          value={q}
          onChange={setQ}
          placeholder="Search battlecards"
          className="max-sm:flex-[1_1_100%] sm:w-[300px]"
        />
        <Seg
          label="Show"
          value={show}
          onChange={setShow}
          options={[
            { value: "active", label: "Active", count: active.length },
            { value: "retired", label: "Retired", count: retired.length },
          ]}
        />
        <span className="flex-1" />
        <span className="text-mute text-[13px] max-sm:hidden">
          {list.length} {list.length === 1 ? "competitor" : "competitors"}
        </span>
      </div>
      {list.length === 0 ? (
        q.trim() ? (
          <NoResults
            title={`No battlecards match “${q.trim()}”`}
            text="Check the spelling, or try fewer words."
            onClear={() => setQ("")}
          />
        ) : (
          <p className="text-mute py-6 text-center text-sm">
            {show === "retired"
              ? "No retired battlecards. Retire one when a competitor stops selling; its record stays in your win rates."
              : "Every battlecard is retired."}
          </p>
        )
      ) : (
        <div className="grid gap-3.5 lg:grid-cols-2">
          {list.map((c) => (
            <article
              key={c.id}
              className="bg-soft hover:bg-line relative flex flex-col gap-3.5 rounded-[22px] px-5 py-[18px] transition-colors has-[[data-row-main]:focus-visible]:outline-2 has-[[data-row-main]:focus-visible]:outline-offset-[3px] max-sm:px-4"
              data-kit-battlecard={c.name}
            >
              <div className="flex items-start gap-3">
                <EntityAvatar name={c.name} size={40} className="bg-card" />
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    data-row-main=""
                    onClick={() => onOpen({ k: "bc", id: c.id })}
                    className="text-left text-[19px] leading-tight font-semibold outline-none after:absolute after:inset-0 after:rounded-[22px] after:content-['']"
                  >
                    {c.name}
                  </button>
                  <p className="text-mute mt-0.5 text-[13px]">
                    {!c.active
                      ? "Retired"
                      : c.openDeals
                        ? `In ${c.openDeals} open ${c.openDeals === 1 ? w("deal", { lower: true }) : w("deal", { plural: true, lower: true })}`
                        : `Not named on an open ${w("deal", { lower: true })}`}{" "}
                    · Updated {fmt.date(c.updatedAt, { year: true })}
                  </p>
                </div>
                <span className="relative z-[1]">
                  <BattlecardMenu card={c} canEdit={canEdit} onOpen={onOpen} onRefresh={onRefresh} />
                </span>
              </div>
              <WinLine record={c.record} />
              <BattlecardBody card={c} />
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function PlaybookSection({
  lib,
  product,
  onOpen,
  onRefresh,
}: {
  lib: KitLibrary;
  product: string | null;
  onOpen: Open;
  onRefresh: () => void;
}) {
  const w = useWord();
  const { options, names } = useSectors();
  const stages = openStages(useStageConfig());
  const [part, setPart] = useState<"objections" | "guides">("objections");
  const [q, setQ] = useState("");
  const [fProd, setFProd] = useState(
    product && lib.products.some((p) => p.code === product) ? product : "",
  );
  const [fSect, setFSect] = useState("");
  const canEdit = lib.can.editPlaybook;

  const seg = (
    <Seg
      label="Playbook"
      value={part}
      onChange={setPart}
      options={[
        { value: "objections", label: "Objections", count: lib.objections.length },
        {
          value: "guides",
          label: (
            <span>
              Discovery<span className="max-sm:hidden"> questions</span>
            </span>
          ),
          count: lib.guides.length,
        },
      ]}
    />
  );

  if (part === "guides") {
    const filled = lib.guides.filter((g) => stages.some((s) => s.stage === g.stageKey)).length;
    return (
      <section className={CARD} aria-label="Discovery questions">
        <div className="flex flex-wrap items-center gap-2.5">
          {seg}
          <span className="flex-1" />
          {lib.products.length > 0 && stages.length > 0 && (
            <span className="text-mute text-[13px] max-sm:hidden">
              {filled} of {lib.products.length * stages.length} filled
            </span>
          )}
        </div>
        {!lib.products.length ? (
          <p className="text-mute py-6 text-center text-sm">
            Discovery questions are written for each {w("product", { lower: true })}. Add your{" "}
            {w("product", { plural: true, lower: true })} in Settings first.
          </p>
        ) : !lib.guides.length ? (
          <EmptyState
            title="No discovery questions yet"
            text={`Add the questions to ask at each stage, for each ${w("product", { lower: true })}. Everyone sees them inside the ${w("deal", { lower: true })} and notes the answers there.`}
            actions={
              canEdit ? (
                <AppButton
                  variant="tertiary"
                  icon={Plus}
                  onClick={() => onOpen({ k: "guideEdit", id: null })}
                >
                  Add questions
                </AppButton>
              ) : null
            }
          />
        ) : (
          <GuideGrid lib={lib} stages={stages} onOpen={onOpen} />
        )}
      </section>
    );
  }

  const list = matchObjections(
    lib.objections.filter(
      (o) => (!fProd || o.productCode === fProd) && (!fSect || o.sector === fSect),
    ),
    q,
  );
  const filtered = !!(fProd || fSect);
  return (
    <section className={CARD} aria-label="Objections">
      <div className="flex flex-wrap items-center gap-2.5">
        {seg}
        {lib.objections.length > 0 && (
          <>
            <KitSearch
              value={q}
              onChange={setQ}
              placeholder="Search what buyers say"
              className="max-sm:flex-[1_1_100%] sm:w-[260px]"
            />
            <KitPick
              icon={Tag}
              label={w("product")}
              allLabel={`All ${w("product", { plural: true, lower: true })}`}
              value={fProd}
              onChange={setFProd}
              options={lib.products.map((p) => ({
                value: p.code,
                label: p.name,
                count: lib.objections.filter((o) => o.productCode === p.code).length,
              }))}
            />
            <KitPick
              icon={Building2}
              label={w("sector")}
              allLabel={`All ${w("sector", { plural: true, lower: true })}`}
              value={fSect}
              onChange={setFSect}
              options={options
                .filter((s) => !s.archived || lib.objections.some((o) => o.sector === s.key))
                .map((s) => ({
                  value: s.key,
                  label: sectorName(names, s.key),
                  count: lib.objections.filter((o) => o.sector === s.key).length,
                }))}
            />
            <span className="flex-1" />
            <span className="text-mute text-[13px] max-sm:hidden">
              {list.length} {list.length === 1 ? "answer" : "answers"}
            </span>
          </>
        )}
      </div>
      {lib.objections.length === 0 ? (
        <EmptyState
          title="No answers yet"
          text="Write down what your best people say when a buyer pushes back on price, timing or what they have today. Everyone can then copy it into a message."
          actions={
            canEdit ? (
              <AppButton
                variant="tertiary"
                icon={Plus}
                onClick={() => onOpen({ k: "ansEdit", id: null })}
              >
                Add answer
              </AppButton>
            ) : null
          }
        />
      ) : list.length === 0 ? (
        q.trim() ? (
          <NoResults
            title={`No answers match “${q.trim()}”`}
            text="Check the spelling, or try fewer words."
            onClear={() => setQ("")}
          />
        ) : (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <p className="text-mute max-w-[420px] text-sm">
              {filtered
                ? `No answers for this ${w("product", { lower: true })} and ${w("sector", { lower: true })} yet. Answers for every ${w("deal", { lower: true })} still show inside it.`
                : "No answers match these filters."}
            </p>
            <AppButton
              variant="secondary"
              onClick={() => {
                setFProd("");
                setFSect("");
              }}
            >
              Show all answers
            </AppButton>
          </div>
        )
      ) : (
        <div className="flex flex-col gap-2">
          {list.map((o) => (
            <AnswerRow
              key={o.id}
              objection={o}
              idPrefix="lib-ans"
              onOpen={() => onOpen({ k: "ans", id: o.id })}
              onEdit={canEdit ? () => onOpen({ k: "ansEdit", id: o.id }) : undefined}
              onDelete={canEdit ? () => deleteAnswer(o, onRefresh) : undefined}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/** Products down, open stages across: a filled cell opens its questions, a dashed one adds them. */
function GuideGrid({
  lib,
  stages,
  onOpen,
}: {
  lib: KitLibrary;
  stages: readonly { stage: string; name: string }[];
  onOpen: Open;
}) {
  const w = useWord();
  const canEdit = lib.can.editPlaybook;
  const cols = {
    gridTemplateColumns: `minmax(160px, 1.4fr) repeat(${stages.length}, minmax(110px, 1fr))`,
  };
  return (
    <div className="overflow-x-auto">
      <div className="flex min-w-0 flex-col gap-2 lg:min-w-max">
        <div
          aria-hidden
          className="text-mute hidden gap-2.5 pr-3.5 pb-1 pl-[18px] text-[12.5px] lg:grid"
          style={cols}
        >
          <span>{w("product")}</span>
          {stages.map((s) => (
            <span key={s.stage} className="truncate">
              {s.name}
            </span>
          ))}
        </div>
        {lib.products.map((p) => (
          <div
            key={p.code}
            role="group"
            aria-label={p.name}
            className="bg-soft grid grid-cols-2 items-center gap-2.5 rounded-2xl py-2.5 pr-3.5 pl-[18px] lg:min-h-[58px] lg:[grid-template-columns:var(--cols)]"
            style={{ "--cols": cols.gridTemplateColumns } as React.CSSProperties}
          >
            <span className="col-span-2 text-[14.5px] font-semibold lg:col-span-1">{p.name}</span>
            {stages.map((s) => {
              const g = lib.guides.find((x) => x.productCode === p.code && x.stageKey === s.stage);
              if (g) {
                return (
                  <button
                    key={s.stage}
                    type="button"
                    onClick={() => onOpen({ k: "guide", id: g.id })}
                    aria-label={`${p.name} at ${s.name}: ${g.questions.length} ${g.questions.length === 1 ? "question" : "questions"}`}
                    className="bg-card inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold whitespace-nowrap transition-shadow hover:shadow-[inset_0_0_0_1.5px_var(--ink)]"
                  >
                    <span className="lg:hidden">{s.name} · </span>
                    {g.questions.length}
                    <span className="max-lg:hidden">
                      {" "}
                      {g.questions.length === 1 ? "question" : "questions"}
                    </span>
                  </button>
                );
              }
              return canEdit ? (
                <button
                  key={s.stage}
                  type="button"
                  onClick={() =>
                    onOpen({ k: "guideEdit", id: null, productCode: p.code, stageKey: s.stage })
                  }
                  aria-label={`Add questions for ${p.name} at ${s.name}`}
                  className="text-mute border-bar2 hover:border-ink hover:text-ink inline-flex h-9 items-center gap-1.5 rounded-full border-[1.5px] border-dashed px-3 text-[13px] font-semibold whitespace-nowrap transition-colors"
                >
                  <Plus aria-hidden className="size-3.5" />
                  <span className="lg:hidden">{s.name}</span>
                  <span className="max-lg:hidden">Add</span>
                </button>
              ) : (
                <span key={s.stage} className="text-mute text-[13px]">
                  <span className="lg:hidden">{s.name}: </span>none yet
                </span>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

function MaterialsSection({
  lib,
  product,
  onOpen,
  onRefresh,
}: {
  lib: KitLibrary;
  /** From an old /materials?product= link: starts as a search for that product. */
  product: string | null;
  onOpen: Open;
  onRefresh: () => void;
}) {
  const w = useWord();
  const { names } = useSectors();
  const [q, setQ] = useState(() => lib.products.find((p) => p.code === product)?.name ?? "");
  const [kind, setKind] = useState("");
  const [show, setShow] = useState<"on" | "retired">("on");
  const offered = lib.materials.filter((m) => !m.retired);
  const retired = lib.materials.filter((m) => m.retired);
  const pool = (show === "retired" ? retired : offered).filter((m) => !kind || m.kind === kind);
  const list = pool.filter(
    (m) =>
      !q.trim() ||
      matches(
        q,
        [
          m.title,
          KIND_LABEL[m.kind],
          m.sector ? sectorName(names, m.sector) : "",
          ...m.productNames,
        ].join(" "),
      ),
  );
  const canEdit = lib.can.editMaterials;

  if (!lib.materials.length) {
    return (
      <section className={CARD}>
        <EmptyState
          title="No materials yet"
          text={`Upload the case studies, datasheets and presentations to send to buyers. Each send is logged on the ${w("deal", { lower: true })}.`}
          actions={
            canEdit ? (
              <AppButton
                variant="tertiary"
                icon={Plus}
                onClick={() => onOpen({ k: "matEdit", id: null })}
              >
                Add material
              </AppButton>
            ) : null
          }
        />
      </section>
    );
  }

  return (
    <section className={CARD} aria-label="Materials">
      <div className="flex flex-wrap items-center gap-2.5">
        <KitSearch
          value={q}
          onChange={setQ}
          placeholder="Search materials"
          className="max-sm:flex-[1_1_100%] sm:w-[280px]"
        />
        <KitPick
          icon={Layers}
          label="Kind"
          allLabel="All kinds"
          value={kind}
          onChange={setKind}
          options={Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }))}
        />
        <Seg
          label="Show"
          value={show}
          onChange={setShow}
          options={[
            { value: "on", label: "Offered", count: offered.length },
            { value: "retired", label: "Retired", count: retired.length },
          ]}
        />
        <span className="flex-1" />
        <span className="text-mute text-[13px] max-sm:hidden">
          {list.length} {list.length === 1 ? "material" : "materials"}
        </span>
      </div>
      {list.length === 0 ? (
        q.trim() ? (
          <NoResults
            title={`No materials match “${q.trim()}”`}
            text="Check the spelling, or try fewer words."
            onClear={() => setQ("")}
          />
        ) : (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <p className="text-mute max-w-[420px] text-sm">
              {show === "retired" && !retired.length
                ? "Nothing is retired. Retire a material when it is out of date, so no one sends it any more."
                : "No materials of this kind."}
            </p>
            <AppButton
              variant="secondary"
              onClick={() => {
                setKind("");
                setShow("on");
              }}
            >
              Show all materials
            </AppButton>
          </div>
        )
      ) : (
        <div className="flex flex-col gap-2">
          {list.map((m) => (
            <MaterialListRow
              key={m.id}
              material={m}
              idPrefix="lib-mat"
              canEdit={canEdit}
              onOpen={() => onOpen({ k: "mat", id: m.id })}
              onEdit={() => onOpen({ k: "matEdit", id: m.id })}
              onRetired={(r) => setMaterialRetired(m, r, onRefresh)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/** The library's modal: one view at a time, Back to the one before (Esc goes back too). */
function KitModal({
  lib,
  stack,
  onPush,
  onBack,
  onClose,
  onDone,
  onRefresh,
}: {
  lib: KitLibrary;
  stack: View[];
  onPush: Open;
  onBack: () => void;
  onClose: () => void;
  onDone: () => void;
  onRefresh: () => void;
}) {
  const w = useWord();
  const fmt = useFormat();
  const { names } = useSectors();
  const stages = openStages(useStageConfig());
  const top = stack.at(-1);
  const [deals, setDeals] = useState<{ id: string; list: BattlecardDeal[] | null }>({
    id: "",
    list: null,
  });
  const bcId = top?.k === "bc" ? top.id : null;
  useEffect(() => {
    if (!bcId) return;
    let live = true;
    void getBattlecardAction(bcId)
      .catch(() => null)
      .then((res) => live && setDeals({ id: bcId, list: res?.ok ? res.data.openDeals : [] }));
    return () => {
      live = false;
    };
  }, [bcId]);

  let title = "";
  let subtitle: string | undefined;
  let lead: React.ReactNode = null;
  let body: React.ReactNode = null;
  // A link to something deleted since (or a mistyped one) still opens, and says so.
  const gone = () => {
    title = "This is no longer in the kit";
    subtitle = "Someone may have deleted it. Close this to go back to the library.";
  };
  const productName = (code: string | null) =>
    lib.products.find((p) => p.code === code)?.name ?? code ?? "";

  if (top) {
    switch (top.k) {
      case "bc": {
        const c = lib.battlecards.find((x) => x.id === top.id);
        if (!c) {
          gone();
          break;
        }
        title = c.name;
        subtitle = `Battlecard · Updated ${fmt.date(c.updatedAt, { year: true })}${c.active ? "" : " · Retired"}`;
        lead = <EntityAvatar name={c.name} size={40} />;
        body = (
          <BattlecardView
            card={c}
            record={c.record}
            openDeals={deals.id === c.id ? deals.list : null}
            canEdit={lib.can.editBattlecards}
            onEdit={() => onPush({ k: "bcEdit", id: c.id })}
            onActive={(active) => setCardActive(c, active, onRefresh)}
          />
        );
        break;
      }
      case "bcEdit": {
        const c = top.id ? lib.battlecards.find((x) => x.id === top.id) : null;
        if (top.id && !c) {
          gone();
          break;
        }
        title = c ? "Edit battlecard" : "New battlecard";
        subtitle = c ? c.name : "Tell everyone how to win against one competitor.";
        body = (
          <BattlecardForm
            key={top.id ?? "new"}
            card={c ?? null}
            onSaved={onDone}
            onCancel={stack.length > 1 ? onBack : onClose}
          />
        );
        break;
      }
      case "ans": {
        const o = lib.objections.find((x) => x.id === top.id);
        if (!o) {
          gone();
          break;
        }
        title = `“${o.text}”`;
        subtitle = `Approved answer · Updated ${fmt.date(o.updatedAt, { year: true })}`;
        body = (
          <AnswerView
            objection={o}
            canEdit={lib.can.editPlaybook}
            onEdit={() => onPush({ k: "ansEdit", id: o.id })}
            onDelete={() => deleteAnswer(o, onRefresh, stack.length > 1 ? onBack : onClose)}
          />
        );
        break;
      }
      case "ansEdit": {
        const o = top.id ? lib.objections.find((x) => x.id === top.id) : null;
        if (top.id && !o) {
          gone();
          break;
        }
        title = o ? "Edit answer" : "New answer";
        subtitle = o
          ? "Changes show to everyone straight away."
          : top.gapId
            ? "Someone asked this and the kit had no answer. Write it once and everyone has it."
            : "Write it once; everyone can copy it into their messages.";
        body = (
          <AnswerForm
            key={top.id ?? `new-${top.gapId ?? ""}`}
            objection={o ?? null}
            preset={top.preset}
            gapId={top.gapId}
            products={lib.products}
            onSaved={onDone}
            onCancel={stack.length > 1 ? onBack : onClose}
          />
        );
        break;
      }
      case "guide": {
        const g = lib.guides.find((x) => x.id === top.id);
        if (!g) {
          gone();
          break;
        }
        title = `${g.productName} at ${stageName(stages, g.stageKey)}`;
        subtitle = `Discovery questions · ${g.questions.length} ${g.questions.length === 1 ? "question" : "questions"}`;
        body = (
          <GuidePanel
            guide={g}
            canEdit={lib.can.editPlaybook}
            onEdit={() => onPush({ k: "guideEdit", id: g.id })}
            onDelete={() => deleteGuide(g, onRefresh, stack.length > 1 ? onBack : onClose)}
          />
        );
        break;
      }
      case "guideEdit": {
        const g = top.id ? lib.guides.find((x) => x.id === top.id) : null;
        if (top.id && !g) {
          gone();
          break;
        }
        const productCode = g?.productCode ?? top.productCode ?? lib.products[0]?.code ?? "";
        const stageKey = g?.stageKey ?? top.stageKey ?? stages[0]?.stage ?? "";
        const fixed = !!(g || top.productCode);
        title = g ? "Edit discovery questions" : "New discovery questions";
        subtitle = fixed
          ? `${productName(productCode)} at ${stageName(stages, stageKey)}`
          : `Pick the ${w("product", { lower: true })} and the stage they are for.`;
        body =
          productCode && stageKey ? (
            <GuideForm
              key={top.id ?? `${productCode}:${stageKey}`}
              guide={g ?? null}
              productCode={productCode}
              stageKey={stageKey}
              products={
                fixed ? [{ code: productCode, name: productName(productCode) }] : lib.products
              }
              stages={
                fixed ? [{ stage: stageKey, name: stageName(stages, stageKey) }] : stages
              }
              guides={lib.guides}
              onSaved={onDone}
              onCancel={stack.length > 1 ? onBack : onClose}
            />
          ) : (
            <p className="text-mute text-sm">
              Discovery questions are written for each {w("product", { lower: true })} at an open
              stage. Add your {w("product", { plural: true, lower: true })} in Settings first.
            </p>
          );
        break;
      }
      case "mat": {
        const m = lib.materials.find((x) => x.id === top.id);
        if (!m) {
          gone();
          break;
        }
        title = m.title;
        subtitle = `${materialMeta(m)} · Added ${fmt.date(m.createdAt, { year: true })}`;
        lead = <KindIcon kind={m.kind} large />;
        body = (
          <MaterialView
            material={m}
            canEdit={lib.can.editMaterials}
            onEdit={() => onPush({ k: "matEdit", id: m.id })}
            onRetired={(r) => setMaterialRetired(m, r, onRefresh)}
          />
        );
        break;
      }
      case "matEdit": {
        const m = top.id ? lib.materials.find((x) => x.id === top.id) : null;
        if (top.id && !m) {
          gone();
          break;
        }
        title = m ? "Edit material" : "Add material";
        subtitle = m
          ? "Everyone sees the new details straight away."
          : "Something to send: a case study, datasheet or presentation.";
        body = (
          <MaterialForm
            key={top.id ?? "new"}
            item={m ?? null}
            preset={top.preset}
            products={lib.products}
            onSaved={onDone}
            onCancel={stack.length > 1 ? onBack : onClose}
          />
        );
        break;
      }
      case "list": {
        const byProduct = top.by === "product";
        const scope = top.key
          ? `for ${byProduct ? productName(top.key) : sectorName(names, top.key)}`
          : byProduct
            ? `not tied to ${withArticle(w("product", { lower: true }))}`
            : `for any ${w("sector", { lower: true })}`;
        if (top.what === "ans") {
          const list = lib.objections.filter((o) =>
            byProduct
              ? top.key
                ? o.productCode === top.key
                : !o.productCode
              : (o.sector ?? null) === top.key,
          );
          title = `Answers ${scope}`;
          subtitle = `${list.length} ${list.length === 1 ? "answer" : "answers"}`;
          body = (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                {list.map((o) => (
                  <AnswerRow
                    key={o.id}
                    objection={o}
                    idPrefix="list-ans"
                    onOpen={() => onPush({ k: "ans", id: o.id })}
                    onEdit={
                      lib.can.editPlaybook ? () => onPush({ k: "ansEdit", id: o.id }) : undefined
                    }
                    onDelete={lib.can.editPlaybook ? () => deleteAnswer(o, onRefresh) : undefined}
                  />
                ))}
                {!list.length && <p className="text-mute text-sm">None yet.</p>}
              </div>
              {lib.can.editPlaybook && (
                <div className="border-line flex justify-end border-t pt-4">
                  <AppButton
                    icon={Plus}
                    onClick={() =>
                      onPush({
                        k: "ansEdit",
                        id: null,
                        preset: byProduct ? { productCode: top.key } : { sector: top.key },
                      })
                    }
                  >
                    Add answer
                  </AppButton>
                </div>
              )}
            </div>
          );
        } else {
          const list = lib.materials.filter(
            (m) =>
              !m.retired &&
              (byProduct
                ? top.key
                  ? m.productCodes.includes(top.key)
                  : !m.productCodes.length
                : (m.sector ?? null) === top.key),
          );
          title = `Materials ${scope}`;
          subtitle = `${list.length} ${list.length === 1 ? "material" : "materials"}`;
          body = (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                {list.map((m) => (
                  <MaterialListRow
                    key={m.id}
                    material={m}
                    idPrefix="list-mat"
                    canEdit={lib.can.editMaterials}
                    onOpen={() => onPush({ k: "mat", id: m.id })}
                    onEdit={() => onPush({ k: "matEdit", id: m.id })}
                    onRetired={(r) => setMaterialRetired(m, r, onRefresh)}
                  />
                ))}
                {!list.length && <p className="text-mute text-sm">None yet.</p>}
              </div>
              {lib.can.editMaterials && (
                <div className="border-line flex justify-end border-t pt-4">
                  <AppButton
                    icon={Plus}
                    onClick={() =>
                      onPush({
                        k: "matEdit",
                        id: null,
                        preset: byProduct
                          ? { productCodes: top.key ? [top.key] : [] }
                          : { sector: top.key },
                      })
                    }
                  >
                    Add material
                  </AppButton>
                </div>
              )}
            </div>
          );
        }
        break;
      }
    }
  }

  const backButton =
    stack.length > 1 ? (
      <button
        type="button"
        onClick={onBack}
        aria-label="Back"
        title="Back"
        className="bg-soft hover:bg-line grid size-9 shrink-0 place-items-center rounded-full transition-colors"
      >
        <ArrowLeft aria-hidden className="size-4" />
      </button>
    ) : null;

  return (
    <DockedDrawer
      open={!!top}
      onClose={onClose}
      title={title || "Kit library"}
      subtitle={subtitle}
      record={false}
      avatar={
        backButton || lead ? (
          <span className="flex shrink-0 items-center gap-2.5">
            {backButton}
            {lead}
          </span>
        ) : undefined
      }
    >
      {body}
    </DockedDrawer>
  );
}

/** Deletes a guide (saving it with no questions), with Undo. */
function deleteGuide(g: GuideView, onRefresh: () => void, after: () => void) {
  void saveGuideAction({ productCode: g.productCode, stageKey: g.stageKey, questions: [] }).then(
    (res) => {
      if (!res.ok) return void notify.error(res.error.message);
      notify.undoable("Questions deleted", () =>
        void saveGuideAction({
          productCode: g.productCode,
          stageKey: g.stageKey,
          questions: g.questions,
        }).then(onRefresh),
      );
      after();
      onRefresh();
    },
  );
}
