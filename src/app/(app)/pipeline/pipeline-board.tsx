"use client";

import { useWord } from "@/components/industry/industry-provider";
import { Term } from "@/components/shared/term";
import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  ArrowRightLeft,
  Columns3,
  List as ListIcon,
  MoreHorizontal,
  Plus,
  Trophy,
  XCircle,
} from "lucide-react";
import { ActionMenu, type MenuItem } from "@/app/(app)/leads/lead-bits";
import { EntityAvatar } from "@/components/shared/entity-avatar";

import { notify } from "@/components/feedback/notify";
import { competitorOptionsAction } from "@/modules/competitors/actions";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DockedDrawer, DockedSplit } from "@/components/shared/docked-drawer";
import { ExportCsvButton } from "@/components/shared/export-csv-button";
import { FilterBar, type FilterGroup } from "@/components/shared/filter-bar";
import { ErrorState, GhostRows, NoResults } from "@/components/shared/page-states";
import { GradeBadge, Pill } from "@/components/shared/pills";
import { NextStepLine } from "@/components/tasks/next-step";
import { useFormat } from "@/components/shared/organisation-locale";
import type { Scope } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import { sectorFilterOptions } from "@/modules/sectors/service";
import { changeStageAction } from "@/modules/pipeline/actions";
import {
  boardToQuery,
  buildBoard,
  firstOpenStage,
  moveOnBoard,
  openStages,
  stageLabels,
  stageStep,
  isScored,
} from "@/modules/pipeline/service";
import { useStageConfig } from "@/components/pipeline/stage-settings";
import { useSectors } from "@/components/sectors/sectors-provider";
import {
  GRADES,
  LOST_REASONS,
  type BoardCard,
  type BoardParams,
  type BoardResult,
  type LostReason,
  LOST_STAGE,
  type StageConfig,
  type StageKey,
  WON_STAGE,
  type OpportunityDetail,
} from "@/modules/pipeline/types";

import type { CommitteeView } from "@/modules/abm/types";
import type { OpportunityPrefill, ScoreView } from "@/modules/intelligence/types";

import { OpportunityDrawerBody, type DealTab } from "./opportunity-drawer";

const GRADE_LABEL = { PLATINUM: "Platinum", GOLD: "Gold", SILVER: "Silver", BRONZE: "Bronze" };
const WON = WON_STAGE;
const LOST = LOST_STAGE;

/**
 * The pipeline board (E1-04) and the deal drawer (E1-05). Filters and the open deal live in the
 * URL; moves show at once, then save.
 */
export function PipelineBoard({
  pipelines = null,
  params,
  result,
  userId,
  editScope,
  openId,
  deal,
  preset,
  accounts,
  owners = [],
  canCreate,
  canEditDeal,
  canContract = false,
  committee = null,
  score = null,
  dealTab = "overview",
  layout = "board",
  prefill = null,
  fill = null,
  draftStages = null,
}: {
  /** Main | Renewals (the organisation's pipelines), at the start of the toolbar; null with one. */
  pipelines?: React.ReactNode;
  params: BoardParams;
  result: BoardResult | "error";
  userId: string;
  editScope: Scope;
  openId: string | null;
  deal: OpportunityDetail | "error" | null;
  preset: StageKey;
  accounts: { id: string; name: string }[];
  /** Who a manager or admin may hand the open deal to; empty for everyone else. */
  owners?: { id: string; name: string }[];
  canCreate: boolean;
  canEditDeal: boolean;
  canContract?: boolean;
  /** The open deal's buying committee with its editor (E3-02). */
  committee?: CommitteeView | null;
  /** The open deal's score explanation (E4-03) and the drawer tab the URL asked for. */
  score?: ScoreView | null;
  dealTab?: DealTab;
  /** Board or list (E4-04); in the URL as `?view=list`. */
  layout?: DealLayout;
  /** What the new-deal form starts with when opened from a recommendation (E5-03). */
  prefill?: OpportunityPrefill | null;
  /** Values from Brutus's confirm card for the new-deal form (E5-13). */
  fill?: Record<string, string> | null;
  /** An unfinished setup's stages from the chat, for the empty board only (read only). */
  draftStages?: StageConfig | null;
}) {
  const w = useWord();
  const stageConfig = useStageConfig();
  const { options: sectors } = useSectors();
  const STAGE_LABEL = stageLabels(stageConfig);
  const fmt = useFormat();
  const router = useRouter();
  const pathname = usePathname();
  const [, startTransition] = useTransition();
  const [view, setView] = useState(params);
  const latest = useRef(params);
  const [layoutView, setLayoutView] = useState(layout);
  const latestLayout = useRef(layout);
  // The drawer the user asked for, ahead of the server: `new` with the column's stage, or an id.
  const [openView, setOpenView] = useState(openId);
  const latestOpen = useRef<{ id: string | null; stage: StageKey }>({ id: openId, stage: preset });
  const serverCards = result === "error" ? [] : result.cards;
  const [cards, setCards] = useState(serverCards);
  const [announce, setAnnounce] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  const [closing, setClosing] = useState<{
    card: BoardCard;
    stage: StageKey;
  } | null>(null);

  // A fresh server answer (new filters, or a saved move) replaces the local board.
  const [seenResult, setSeenResult] = useState(result);
  if (seenResult !== result) {
    setSeenResult(result);
    setCards(serverCards);
  }
  const [seenParams, setSeenParams] = useState(params);
  if (seenParams !== params) {
    setSeenParams(params);
    setView(params);
  }
  const [seenLayout, setSeenLayout] = useState(layout);
  if (seenLayout !== layout) {
    setSeenLayout(layout);
    setLayoutView(layout);
  }
  const [seenOpen, setSeenOpen] = useState(openId);
  if (seenOpen !== openId) {
    setSeenOpen(openId);
    setOpenView(openId);
  }
  useEffect(() => {
    latest.current = params;
    latestOpen.current = { id: openId, stage: preset };
    latestLayout.current = layout;
  }, [params, openId, preset, layout]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const canMove = (c: BoardCard) =>
    editScope === "all" || (editScope === "own" && c.ownerId === userId);

  // Each navigation builds on the latest list and drawer the user asked for, not on a render
  // that is about to be replaced, so closing the drawer and filtering never undo each other.
  function navigate() {
    const query = boardToQuery(latest.current);
    if (latestLayout.current === "list") query.view = "list";
    const open = latestOpen.current;
    if (open.id) query.open = open.id;
    if (open.id === "new" && open.stage !== firstOpenStage(stageConfig)) query.stage = open.stage;
    const qs = new URLSearchParams(query).toString();
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  }

  function go(next: Partial<BoardParams>) {
    const merged = { ...latest.current, ...next };
    latest.current = merged;
    setView(merged);
    navigate();
  }

  function setLayout(next: DealLayout) {
    latestLayout.current = next;
    setLayoutView(next);
    navigate();
  }

  function setOpen(id: string | null, stage: StageKey = firstOpenStage(stageConfig)) {
    latestOpen.current = { id, stage };
    setOpenView(id);
    navigate();
  }

  /** Moves a card, saves it, and offers Undo. Losing passes the reason and note. */
  async function move(
    card: BoardCard,
    stage: StageKey,
    extra: { lostReason?: string; lostNote?: string; lostToCompetitorId?: string } = {},
    undoable = true,
  ): Promise<boolean> {
    const from = card.stage;
    setCards((cs) => moveOnBoard(cs, card.id, stage, stageConfig));
    const res = await changeStageAction(card.id, { stage, ...extra });
    if (!res.ok) {
      setCards((cs) =>
        cs.some((c) => c.id === card.id)
          ? cs.map((c) => (c.id === card.id ? card : c))
          : [...cs, card],
      );
      notify.error(res.error.message);
      return false;
    }
    const message =
      stage === WON
        ? "Marked as won"
        : stage === LOST
          ? "Marked as lost"
          : `Moved to ${STAGE_LABEL[stage]}`;
    setAnnounce(`${card.name} ${message.toLowerCase()}.`);
    if (undoable) {
      notify.undoable(message, () => {
        setCards((cs) => [...cs.filter((c) => c.id !== card.id), card]);
        void changeStageAction(card.id, { stage: from }).then((r) => {
          if (!r.ok) notify.error(r.error.message);
          router.refresh();
        });
      });
    } else {
      notify.success(message);
    }
    router.refresh();
    return true;
  }

  function onDragEnd(e: DragEndEvent) {
    setDragging(null);
    const card = cards.find((c) => c.id === e.active.id);
    const target = e.over?.id as StageKey | undefined;
    if (!card || !target || target === card.stage) return;
    if (target === WON || target === LOST) {
      setClosing({ card, stage: target });
      return;
    }
    void move(card, target);
  }

  function onKey(card: BoardCard, e: React.KeyboardEvent) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    if (!canMove(card)) {
      setAnnounce("Only the deal's owner or a manager can move it.");
      return;
    }
    const next = stageStep(card.stage, e.key === "ArrowRight" ? 1 : -1, stageConfig);
    if (next) void move(card, next);
  }

  // Keep focus on a card after a keyboard move re-renders it in another column.
  const focusId = useRef<string | null>(null);
  useEffect(() => {
    if (!focusId.current) return;
    document.querySelector<HTMLElement>(`[data-deal-id="${focusId.current}"]`)?.focus();
  });

  const dealCard: BoardCard | null =
    deal && deal !== "error"
      ? {
          id: deal.id,
          name: deal.name,
          account: deal.account.name,
          stage: deal.stage,
          amount: deal.amount,
          weightedValue: deal.weightedValue,
          grade: deal.grade,
          score: deal.score,
          ownerId: deal.ownerId,
        }
      : null;
  const drawerDeal = openView === openId ? deal : null;
  const drawerTitle =
    openView === "new"
      ? `New ${w("deal", { lower: true })}`
      : drawerDeal && drawerDeal !== "error"
        ? drawerDeal.name
        : w("deal");

  if (result === "error") {
    return (
      <>
        {pipelines}
        <section className="bg-card rounded-card p-4 md:p-[26px]">
          <ErrorState title="Couldn't load the pipeline" onRetry={() => router.refresh()} />
        </section>
      </>
    );
  }

  const ownerNames = new Map(result.owners.map((o) => [o.id, o.name]));
  /** The card's ⋯ menu, as on the Leads board: move to another stage, or close it. */
  function cardItems(card: BoardCard): MenuItem[] {
    return [
      ...openStages(stageConfig)
        .filter((st) => st.stage !== card.stage)
        .map((st) => ({
          label: STAGE_LABEL[st.stage],
          icon: ArrowRightLeft,
          onSelect: () => void move(card, st.stage),
        })),
      "separator" as const,
      { label: "Mark as won", icon: Trophy, onSelect: () => setClosing({ card, stage: WON }) },
      { label: "Mark as lost", icon: XCircle, onSelect: () => setClosing({ card, stage: LOST }) },
    ];
  }

  const groups: FilterGroup[] = [
    {
      key: "owner",
      label: "Owner",
      options: result.owners.map((o) => ({ value: o.id, label: o.name })),
    },
    {
      key: "grade",
      label: "Grade",
      options: GRADES.map((g) => ({ value: g, label: GRADE_LABEL[g] })),
    },
    {
      key: "sector",
      label: w("sector"),
      options: sectorFilterOptions(sectors),
    },
  ];
  const columns = buildBoard(cards, stageConfig);
  const shown = columns.reduce((n, c) => n + c.count, 0);
  const filtered = !!(view.q || view.owner.length || view.grade.length || view.sector.length);

  return (
    // The board's columns scroll on their own, so it fits the window (min-h-0); the list grows
    // with its rows like any other list.
    <DockedSplit className={cn("md:flex-1", layoutView === "board" && "min-h-0")}>
      <section className="flex min-w-0 flex-1 flex-col gap-4 md:min-h-0">
        <p aria-live="polite" className="sr-only">
          {announce}
        </p>
        {result.grandTotal === 0 ? (
          <>
            {pipelines}
            <EmptyBoard
              columns={emptyColumns(draftStages ?? stageConfig)}
              deal={w("deal", { lower: true })}
              lead={w("lead", { lower: true })}
              leads={w("lead", { plural: true, lower: true })}
              canCreate={canCreate}
              onAdd={() => setOpen("new")}
            />
          </>
        ) : (
          <>
            <FilterBar
              searchLabel="Search deals"
              searchPlaceholder="Search deal or account"
              search={view.q}
              onSearchChange={(q) => go({ q })}
              groups={groups}
              selected={{ owner: view.owner, grade: view.grade, sector: view.sector }}
              onSelectedChange={(key, values) => go({ [key]: values })}
              shown={shown}
              total={result.grandTotal}
              onClearAll={() => go({ q: "", owner: [], grade: [], sector: [] })}
              compact
              leading={pipelines ?? undefined}
            >
              <ExportCsvButton iconOnly entity="opportunities" query={boardToQuery(view)} />
              <LayoutSwitch value={layoutView} onChange={setLayout} />
            </FilterBar>
            {shown === 0 && filtered ? (
              <div className="bg-card rounded-card p-4 md:p-[26px]">
                <NoResults
                  title="No deals match"
                  text="Try another name, or clear the filters."
                  onClear={() => go({ q: "", owner: [], grade: [], sector: [] })}
                />
              </div>
            ) : layoutView === "list" ? (
              <div className="bg-card rounded-card p-3 md:p-4">
                <DealList
                  cards={cards}
                  owners={result.owners}
                  openId={openView}
                  onOpen={(id) => setOpen(id)}
                />
              </div>
            ) : (
              <DndContext
                sensors={sensors}
                onDragStart={(e) => setDragging(String(e.active.id))}
                onDragCancel={() => setDragging(null)}
                onDragEnd={onDragEnd}
              >
                <div
                  className={cn(
                    "-mx-4 grid snap-x snap-mandatory scroll-px-4 auto-cols-[82%] grid-flow-col gap-3 overflow-x-auto px-4 pb-1",
                    // One column per open stage, however many the organisation has (E12-17).
                    "md:mx-0 md:snap-none md:scroll-px-0 md:grid-flow-row md:grid-cols-[repeat(var(--stage-columns),minmax(240px,1fr))] md:px-0",
                    // Desktop: the board fills the panel and each column scrolls its own cards.
                    "md:min-h-0 md:flex-1 md:grid-rows-1",
                  )}
                  style={{ "--stage-columns": columns.length } as React.CSSProperties}
                >
                  {columns.map((col) => (
                    <Column key={col.stage} stage={col.stage} label={STAGE_LABEL[col.stage]}>
                      <header className="flex min-h-[30px] items-center gap-2 px-1.5 pb-1.5">
                        <h2 className="text-[15px] font-semibold">{STAGE_LABEL[col.stage]}</h2>
                        <span
                          data-testid="column-count"
                          className="bg-soft text-mute rounded-full px-2 py-px text-xs font-semibold tabular-nums"
                        >
                          {col.count}
                        </span>
                        <span
                          data-testid="column-totals"
                          className="text-mute ml-auto text-[12.5px] whitespace-nowrap tabular-nums"
                        >
                          {fmt.valueCompact(col.total)} · w {fmt.valueCompact(col.weighted)}
                        </span>
                      </header>
                      <div
                        data-testid="column-cards"
                        className="-mx-1 flex flex-1 flex-col gap-2 px-1 md:min-h-0 md:[scrollbar-width:thin] md:overflow-y-auto"
                      >
                        {col.cards.map((c) => (
                          <DealCard
                            key={c.id}
                            card={c}
                            movable={canMove(c)}
                            dragging={dragging === c.id}
                            selected={openView === c.id}
                            ownerName={ownerNames.get(c.ownerId)}
                            menu={canMove(c) ? cardItems(c) : null}
                            onOpen={() => setOpen(c.id)}
                            onKeyDown={(e) => {
                              focusId.current = c.id;
                              onKey(c, e);
                            }}
                          />
                        ))}
                      </div>
                      {canCreate && (
                        <button
                          type="button"
                          onClick={() => setOpen("new", col.stage)}
                          className="text-mute hover:text-ink inline-flex items-center gap-1 self-start rounded-md px-1.5 pt-1 text-[13px] font-semibold transition-colors"
                        >
                          <Plus aria-hidden className="size-3.5" />
                          {`Add ${w("deal", { lower: true })}`}
                        </button>
                      )}
                    </Column>
                  ))}
                </div>
                {dragging && (
                  <div className="grid grid-cols-2 gap-3">
                    <CloseZone id={WON} label="Drop here to mark as won" icon={Trophy} text="Won" />
                    <CloseZone
                      id={LOST}
                      label="Drop here to mark as lost"
                      icon={XCircle}
                      text="Lost"
                      danger
                    />
                  </div>
                )}
              </DndContext>
            )}
          </>
        )}
      </section>

      <DockedDrawer
        open={!!openView}
        onClose={() => setOpen(null)}
        title={drawerTitle}
        subtitle={
          drawerDeal && drawerDeal !== "error"
            ? `${drawerDeal.account.name} · ${STAGE_LABEL[drawerDeal.stage]}`
            : undefined
        }
      >
        {openView && (openView === "new" || openView === openId) ? (
          <OpportunityDrawerBody
            key={openView}
            openId={openView}
            deal={drawerDeal}
            preset={latestOpen.current.stage}
            accounts={accounts}
            owners={owners}
            canCreate={canCreate}
            canEdit={canEditDeal}
            canContract={canContract}
            committee={committee}
            score={score}
            initialTab={dealTab}
            prefill={prefill}
            fill={fill}
            onMove={(stage) => dealCard && void move(dealCard, stage)}
            onCloseDeal={(stage) => dealCard && setClosing({ card: dealCard, stage })}
            onSaved={(id) => (openView === "new" ? setOpen(id) : router.refresh())}
            onCancel={() => (openView === "new" ? setOpen(null) : undefined)}
            onRetry={() => router.refresh()}
          />
        ) : (
          openView && <GhostRows count={4} />
        )}
      </DockedDrawer>

      {closing?.stage === WON && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setClosing(null)}
          icon={Trophy}
          title={`Mark ${closing.card.name} as won?`}
          description={`${fmt.valueCompact(closing.card.amount)} moves from the pipeline to won deals.`}
          actionLabel="Mark as won"
          onConfirm={() => {
            const card = closing.card;
            setClosing(null);
            void move(card, WON);
          }}
        />
      )}
      {closing?.stage === LOST && (
        <LostDialog
          card={closing.card}
          onCancel={() => setClosing(null)}
          onConfirm={async (reason, note, competitorId) => {
            const ok = await move(
              closing.card,
              LOST,
              { lostReason: reason, lostNote: note, lostToCompetitorId: competitorId },
              false,
            );
            if (ok) setClosing(null);
          }}
        />
      )}
    </DockedSplit>
  );
}

/** The empty board's columns: every open stage, then the won stage, tinted, last. */
function emptyColumns(config: StageConfig): EmptyColumn[] {
  const won = config.find((c) => c.stage === WON);
  return [
    ...openStages(config).map((c) => ({ stage: c.stage, label: c.name, won: false })),
    ...(won ? [{ stage: won.stage, label: won.name, won: true }] : []),
  ];
}

type EmptyColumn = { stage: StageKey; label: string; won: boolean };

/**
 * P1: a pipeline with nothing in it yet. Every stage from setup is a column with a count of 0,
 * and the first holds one dashed card that starts the first record.
 */
function EmptyBoard({
  columns,
  deal,
  lead,
  leads,
  canCreate,
  onAdd,
}: {
  columns: EmptyColumn[];
  deal: string;
  lead: string;
  leads: string;
  canCreate: boolean;
  onAdd: () => void;
}) {
  return (
    <div
      data-testid="empty-board"
      className={cn(
        "-mx-4 grid snap-x snap-mandatory scroll-px-4 auto-cols-[82%] grid-flow-col gap-3 overflow-x-auto px-4 pb-1",
        "md:mx-0 md:snap-none md:scroll-px-0 md:grid-flow-row md:grid-cols-[repeat(var(--stage-columns),minmax(112px,1fr))] md:px-0",
        "md:min-h-0 md:flex-1 md:grid-rows-1",
      )}
      style={{ "--stage-columns": columns.length } as React.CSSProperties}
    >
      {columns.map((col, i) => (
        <section
          key={col.stage}
          aria-label={col.label}
          data-won={col.won || undefined}
          className={cn(
            "flex min-h-[360px] snap-start flex-col gap-2 rounded-[22px] p-2.5",
            col.won
              ? "bg-[color-mix(in_srgb,var(--signal)_12%,var(--card))]"
              : "bg-[color-mix(in_srgb,var(--card)_35%,transparent)]",
          )}
        >
          <h2 className="px-1.5 pt-1 text-[15px] font-semibold">
            {col.label}
            <span
              data-testid="column-count"
              className="bg-card ml-1.5 rounded-full px-2 py-0.5 text-xs font-semibold"
            >
              0
            </span>
          </h2>
          {i === 0 && (
            <div className="border-bar2 text-mute flex flex-col items-start gap-2 rounded-[16px] border-[1.5px] border-dashed p-3.5 text-[13px] leading-snug">
              <b className="text-ink text-sm">{`Your first ${deal} starts here`}</b>
              {canCreate ? (
                <>
                  <span>
                    Add one by hand, or{" "}
                    <Link
                      href="/leads?import=1"
                      className="text-ink font-semibold underline underline-offset-2"
                    >
                      import a spreadsheet
                    </Link>{" "}
                    {`of ${leads}.`}
                  </span>
                  <button
                    type="button"
                    onClick={onAdd}
                    className="bg-ink text-main focus-visible:ring-signal mt-0.5 inline-flex max-w-full items-center gap-1 rounded-full px-3 py-1.5 text-[13px] font-semibold whitespace-nowrap outline-none focus-visible:ring-2"
                    aria-label={`Add ${deal}`}
                  >
                    <Plus aria-hidden className="size-3.5" strokeWidth={2.6} />
                    <span className="truncate">{`Add ${deal}`}</span>
                  </button>
                </>
              ) : (
                <span>{`Convert a qualified ${lead} and it lands here.`}</span>
              )}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

function Column({
  stage,
  label,
  children,
}: {
  stage: StageKey;
  label: string;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: stage });
  return (
    <section
      ref={setNodeRef}
      aria-label={label}
      className={cn(
        "bg-card flex min-h-[360px] snap-start flex-col gap-2 rounded-[24px] px-3 pt-3.5 pb-3 transition-shadow md:min-h-0",
        isOver && "shadow-[inset_0_0_0_2px_var(--ink)]",
      )}
    >
      {children}
    </section>
  );
}

function DealCard({
  card,
  movable,
  dragging,
  selected,
  ownerName,
  menu,
  onOpen,
  onKeyDown,
}: {
  card: BoardCard;
  movable: boolean;
  dragging: boolean;
  selected: boolean;
  ownerName?: string;
  menu: MenuItem[] | null;
  onOpen: () => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
}) {
  const fmt = useFormat();
  const { setNodeRef, listeners, attributes, transform } = useDraggable({
    id: card.id,
    disabled: !movable,
  });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      role="button"
      tabIndex={0}
      data-deal-id={card.id}
      aria-roledescription="deal"
      aria-label={`${card.name}, ${card.account}, ${fmt.valueCompact(card.amount)}`}
      aria-describedby={undefined}
      aria-pressed={selected}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
          return;
        }
        onKeyDown(e);
      }}
      style={transform ? { transform: `translate(${transform.x}px, ${transform.y}px)` } : undefined}
      className={cn(
        "bg-soft hover:bg-line focus-visible:outline-ink relative flex flex-col gap-2.5 rounded-2xl p-3 transition-[background-color,opacity] select-none focus-visible:outline-2",
        movable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
        selected && "shadow-[inset_0_0_0_2px_var(--ink)]",
        dragging && "z-10 opacity-35",
      )}
    >
      <span className="flex items-start gap-2">
        <span className="line-clamp-2 min-w-0 flex-1 text-sm leading-[1.3] font-semibold">
          {card.name}
        </span>
        {menu && (
          // The menu is not a drag handle, and opening it must not open the deal.
          <span
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <ActionMenu
              title={`Move ${card.name}`}
              items={menu}
              trigger={
                <button
                  type="button"
                  aria-label={`Move ${card.name}`}
                  className="bg-card hover:bg-shell grid size-7 shrink-0 place-items-center rounded-full"
                >
                  <MoreHorizontal aria-hidden className="size-3.5" />
                </button>
              }
            />
          </span>
        )}
      </span>
      <span className="text-mute -mt-1.5 truncate text-[12.5px]">
        {/* a deal named after its company would say the same thing twice */}
        {card.account !== card.name && `${card.account} · `}
        <span className="text-ink font-semibold tabular-nums">{fmt.valueCompact(card.amount)}</span>
      </span>
      <span className="flex items-center gap-1.5">
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          {isScored(card.score) ? (
            <GradeBadge grade={card.grade} score={card.score} />
          ) : (
            <Pill>Not scored</Pill>
          )}
          <NextStepLine step={card.nextStep} />
        </span>
        {ownerName && <EntityAvatar name={ownerName} size={24} className="bg-card" />}
      </span>
    </div>
  );
}

export type DealLayout = "board" | "list";

const LAYOUTS = [
  { key: "board", label: "Board", icon: Columns3 },
  { key: "list", label: "List", icon: ListIcon },
] as const;

/** Board | List (design system, "Tabs and segmented controls": how you view the same thing). */
function LayoutSwitch({
  value,
  onChange,
}: {
  value: DealLayout;
  onChange: (next: DealLayout) => void;
}) {
  return (
    <div role="radiogroup" aria-label="View" className="flex gap-1.5">
      {LAYOUTS.map(({ key, label, icon: Icon }) => (
        <button
          key={key}
          type="button"
          role="radio"
          aria-checked={value === key}
          onClick={() => value !== key && onChange(key)}
          className={cn(
            "flex items-center gap-1.5 rounded-full py-[5px] pr-[13px] pl-[5px] text-sm font-medium transition-colors",
            value === key ? "bg-ink text-shell" : "bg-soft hover:bg-line",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "grid size-[22px] place-items-center rounded-full",
              value === key ? "bg-shell text-ink" : "",
            )}
          >
            <Icon className="size-3.5" />
          </span>
          {label}
        </button>
      ))}
    </div>
  );
}

/** The same open deals as a list (E4-04): stage, grade badge, value, weighted, owner, close. */
function DealList({
  cards,
  owners,
  openId,
  onOpen,
}: {
  cards: BoardCard[];
  owners: { id: string; name: string }[];
  openId: string | null;
  onOpen: (id: string) => void;
}) {
  const w = useWord();
  const STAGE_LABEL = stageLabels(useStageConfig());
  const fmt = useFormat();
  const ownerName = new Map(owners.map((o) => [o.id, o.name]));
  const rows = [...cards].sort((a, b) => b.amount - a.amount);
  const grid = "md:grid-cols-[minmax(0,2.2fr)_92px_124px_88px_88px_minmax(0,1fr)_92px]";
  return (
    <div className="flex flex-col gap-2">
      {/* column names for the wide layout; on phones each row labels itself */}
      <div
        data-testid="deal-list-head"
        className={cn("text-mute hidden gap-x-3 px-3.5 text-xs md:grid", grid)}
      >
        <span>{w("deal")}</span>
        <span>Stage</span>
        <span>
          <Term k="grade" />
        </span>
        <span className="justify-self-end">Value</span>
        <span className="justify-self-end">
          <Term k="weighted" />
        </span>
        <span>Owner</span>
        <span className="justify-self-end">Close</span>
      </div>
      <ul data-testid="deal-list" aria-label="Deals" className="flex flex-col gap-2">
        {rows.map((c) => (
          <li
            key={c.id}
            data-testid="deal-row"
            className={cn(
              "bg-soft hover:bg-line grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1.5 rounded-2xl px-3.5 py-3 transition-colors",
              grid,
              openId === c.id && "outline-ink outline-2",
            )}
          >
            <span className="min-w-0">
              <button
                type="button"
                aria-expanded={openId === c.id}
                onClick={() => onOpen(c.id)}
                className="block max-w-full truncate text-left text-sm font-semibold"
              >
                {c.name}
              </button>
              {c.account !== c.name && (
                <span className="text-mute block truncate text-xs">{c.account}</span>
              )}
            </span>
            <span className="justify-self-end md:justify-self-start">
              <Pill>{STAGE_LABEL[c.stage]}</Pill>
            </span>
            <span>
              {isScored(c.score) ? (
                <GradeBadge grade={c.grade} score={c.score} />
              ) : (
                <Pill>Not scored</Pill>
              )}
            </span>
            <span className="justify-self-end text-sm font-bold tabular-nums">
              {fmt.valueCompact(c.amount)}
            </span>
            <span className="text-mute hidden justify-self-end text-sm tabular-nums md:block">
              <span className="sr-only">Weighted </span>w {fmt.valueCompact(c.weightedValue)}
            </span>
            <span className="text-mute hidden truncate text-sm md:block">
              {ownerName.get(c.ownerId) ?? ""}
            </span>
            <span className="text-mute hidden justify-self-end text-xs md:block">
              {c.closeDate ? fmt.day(c.closeDate, { year: false }) : ""}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CloseZone({
  id,
  label,
  text,
  icon: Icon,
  danger,
}: {
  id: string;
  label: string;
  text: string;
  icon: typeof Trophy;
  danger?: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <section
      ref={setNodeRef}
      aria-label={label}
      className={cn(
        "flex h-20 items-center justify-center gap-2 rounded-[22px] border-2 border-dashed text-sm font-semibold transition-colors",
        danger ? "border-danger/50 text-danger" : "border-ink/40",
        isOver && (danger ? "bg-danger/10 border-danger" : "bg-soft border-ink"),
      )}
    >
      <Icon aria-hidden className="size-4" />
      {text}
    </section>
  );
}

/** "Mark as lost": a reason is required (design system, Modals), the note is optional. */
function LostDialog({
  card,
  onCancel,
  onConfirm,
}: {
  card: BoardCard;
  onCancel: () => void;
  onConfirm: (reason: LostReason, note: string, competitorId: string) => Promise<void>;
}) {
  const [reason, setReason] = useState<LostReason | null>(null);
  const [note, setNote] = useState("");
  // E15-07: who it went to, from the organisation's competitors (optional).
  const [competitorId, setCompetitorId] = useState("");
  const [competitors, setCompetitors] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    void competitorOptionsAction()
      .then((res) => res.ok && setCompetitors(res.data))
      .catch(() => undefined);
  }, []);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onCancel()}
      destructive
      icon={XCircle}
      title={`Mark ${card.name} as lost?`}
      description="It leaves the pipeline. You can reopen it from the deal later."
      actionLabel="Mark as lost"
      busyLabel="Marking as lost"
      busy={busy}
      onConfirm={async () => {
        if (!reason) {
          setError(true);
          return;
        }
        setBusy(true);
        await onConfirm(reason, note, reason === "Chose a competitor" ? competitorId : "");
        setBusy(false);
      }}
    >
      <div className="mt-4 flex flex-col gap-3">
        <div role="radiogroup" aria-label="Reason" className="flex flex-wrap gap-1.5">
          {LOST_REASONS.map((r) => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={reason === r}
              onClick={() => {
                setReason(r);
                setError(false);
              }}
              className={cn(
                "rounded-full border px-3 py-1.5 text-[13px] transition-colors",
                reason === r
                  ? "bg-ink text-shell border-ink"
                  : "bg-soft border-line hover:border-ink",
              )}
            >
              {r}
            </button>
          ))}
        </div>
        {error && <p className="text-danger text-[13px]">Pick a reason.</p>}
        {reason === "Chose a competitor" && competitors.length > 0 && (
          <label className="flex flex-col gap-1.5 text-[13px] font-medium">
            Which competitor? (optional)
            <select
              value={competitorId}
              onChange={(e) => setCompetitorId(e.target.value)}
              className="bg-soft border-line focus:border-ink h-10 rounded-[16px] border px-3 text-sm font-normal outline-none"
            >
              <option value="">Not sure</option>
              {competitors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="flex flex-col gap-1.5 text-[13px] font-medium">
          Note (optional)
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
            rows={2}
            className="bg-soft border-line focus:border-ink rounded-[16px] border px-3.5 py-2.5 text-sm font-normal outline-none"
          />
        </label>
      </div>
    </ConfirmDialog>
  );
}
