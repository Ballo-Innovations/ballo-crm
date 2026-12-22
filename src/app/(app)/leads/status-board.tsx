"use client";

import { useOptimistic, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  Handshake,
  MoreHorizontal,
  X,
} from "lucide-react";
import { LeadStatus } from "@prisma/client";

import { useWord } from "@/components/industry/industry-provider";
import { cn } from "@/lib/utils";
import { replyState } from "@/modules/pipeline/service";
import {
  LEAD_STATUS_LABEL,
  type LeadBoardColumn,
  type LeadBoardResult,
  type LeadRow,
} from "@/modules/pipeline/types";

import {
  ActionMenu,
  DisqualifyDialog,
  FitBadge,
  NurtureDialog,
  OwnerControl,
  ReplyChip,
  channelLabel,
  leadEditable,
  useLeadChanges,
  usePhone,
  type MenuItem,
  type Viewer,
} from "./lead-bits";

type Asking = { lead: LeadRow; to: typeof LeadStatus.NURTURE | typeof LeadStatus.DISQUALIFIED };

const isOverdue = (lead: LeadRow, now: Date) =>
  replyState(
    {
      status: lead.status,
      createdAt: new Date(lead.createdAt),
      slaDueAt: lead.slaDueAt ? new Date(lead.slaDueAt) : null,
      firstTouchAt: lead.firstTouchAt ? new Date(lead.firstTouchAt) : null,
    },
    now,
  ).kind === "overdue";

/**
 * Option B, "Status board" (page review of 16 Dec 2026): New, Contacted, Qualified and Nurture
 * as columns. Drag a card to change its status (on a phone, use its menu). Nurture asks for a
 * revisit date and Disqualify for a reason, in the same dialogs the list uses; Convert opens the
 * lead on its convert form. Converted and disqualified leads sit behind Closed.
 */
export function StatusBoard({
  board,
  now,
  viewer,
  owners,
  canEdit,
  reviews,
  openId,
  onOpen,
  onConvert,
  onShowList,
  fill = false,
}: {
  board: LeadBoardResult;
  now: Date;
  viewer: Viewer;
  owners: { id: string; name: string }[];
  canEdit: boolean;
  /** May see the review queue's rejected suggestions. */
  reviews: boolean;
  openId: string | null;
  onOpen: (id: string) => void;
  onConvert: (id: string) => void;
  /** Leaves the board for the list, on this status's tab. */
  onShowList: (status: LeadStatus | "CLOSED") => void;
  /** Desktop: fill the parent's height, each column scrolling its own cards. */
  fill?: boolean;
}) {
  const w = useWord();
  const router = useRouter();
  const phone = usePhone();
  const changes = useLeadChanges();
  const leads = w("lead", { plural: true, lower: true });
  const [moves, addMove] = useOptimistic<
    Readonly<Record<string, LeadStatus>>,
    { id: string; status: LeadStatus }
  >({}, (cur, m) => ({ ...cur, [m.id]: m.status }));
  const [, startMove] = useTransition();
  const [dragging, setDragging] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const [asking, setAsking] = useState<Asking | null>(null);
  const [askErrors, setAskErrors] = useState<Record<string, string>>({});
  const [askBusy, startAsk] = useTransition();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const columnRefs = useRef<Partial<Record<LeadStatus, HTMLElement | null>>>({});

  const everyCard = board.columns.flatMap((c) => c.rows);
  const byId = new Map(everyCard.map((r) => [r.id, r]));
  const statusOf = (r: LeadRow) => moves[r.id] ?? r.status;

  // The columns with any move in flight already applied, so a dropped card lands at once.
  const columns: LeadBoardColumn[] = board.columns.map((col) => {
    const leaving = col.rows.filter((r) => statusOf(r) !== col.status);
    const arriving = everyCard
      .filter((r) => r.status !== col.status && moves[r.id] === col.status)
      .map((r) => ({ ...r, status: col.status }));
    return {
      ...col,
      rows: [...arriving, ...col.rows.filter((r) => statusOf(r) === col.status)],
      total: col.total - leaving.length + arriving.length,
      overdue: col.overdue - leaving.filter((r) => isOverdue(r, now)).length,
      noNextStep:
        col.noNextStep -
        leaving.filter((r) => !r.nextStep).length +
        arriving.filter((r) => !r.nextStep).length,
    };
  });
  const closedNow =
    board.closed.total + everyCard.filter((r) => moves[r.id] === LeadStatus.DISQUALIFIED).length;

  function commit(
    lead: LeadRow,
    input: Record<string, string> & { status: LeadStatus },
    after?: (fields: Record<string, string> | null) => void,
  ) {
    const optimistic = !after;
    const run = async () => {
      if (optimistic) addMove({ id: lead.id, status: input.status });
      const fields = await changes.move(lead, input);
      setAnnounce(
        fields
          ? `${lead.company} did not move`
          : `${lead.company} moved to ${LEAD_STATUS_LABEL[input.status]}`,
      );
      after?.(fields);
    };
    if (optimistic) startMove(run);
    else startAsk(run);
  }

  function move(lead: LeadRow, to: LeadStatus) {
    if (to === statusOf(lead)) return;
    if (to === LeadStatus.NURTURE || to === LeadStatus.DISQUALIFIED) {
      setAskErrors({});
      setAsking({ lead, to });
      return;
    }
    commit(lead, { status: to });
  }

  function answered(fields: Record<string, string> | null) {
    // Field errors keep the dialog open to fix them; anything else has said why in a toast.
    if (fields && Object.keys(fields).length > 0) setAskErrors(fields);
    else setAsking(null);
  }

  function onDragEnd(e: DragEndEvent) {
    setDragging(null);
    const lead = byId.get(String(e.active.id));
    const to = e.over ? (String(e.over.id) as LeadStatus) : null;
    if (lead && to) move(lead, to);
  }

  function cardItems(lead: LeadRow): MenuItem[] {
    const here = statusOf(lead);
    return [
      ...board.columns
        .filter((c) => c.status !== here)
        .map((c) => ({
          label: LEAD_STATUS_LABEL[c.status],
          icon: ArrowRightLeft,
          onSelect: () => move(lead, c.status),
        })),
      "separator",
      {
        label: `Convert to ${w("deal", { lower: true })}`,
        icon: Handshake,
        onSelect: () => onConvert(lead.id),
      },
      { label: "Disqualify", icon: X, onSelect: () => move(lead, LeadStatus.DISQUALIFIED) },
    ];
  }

  const closedItems: MenuItem[] = [
    ...board.closed.rows.map((r) => ({
      label: r.company,
      avatar: r.company,
      hint:
        r.status === LeadStatus.DISQUALIFIED && r.rejectedReason
          ? `Disqualified: ${r.rejectedReason}`
          : LEAD_STATUS_LABEL[r.status],
      onSelect: () => onOpen(r.id),
    })),
  ];
  if (board.closed.total > board.closed.rows.length) {
    closedItems.push({
      label: `See all ${board.closed.total} in the list`,
      onSelect: () => onShowList("CLOSED"),
    });
  }
  if (reviews && board.rejected > 0) {
    if (closedItems.length) closedItems.push("separator");
    closedItems.push({
      label: `Rejected suggestions (${board.rejected})`,
      icon: X,
      onSelect: () => router.push("/leads?view=rejected"),
    });
  }
  if (closedItems.length === 0) {
    closedItems.push({ label: "Nothing closed yet", disabled: true, onSelect: () => {} });
  }
  const activeLead = dragging ? byId.get(dragging) : undefined;

  return (
    <div className={cn("flex min-w-0 flex-col gap-3", fill && "md:min-h-0 md:flex-1")}>
      <div className="flex flex-wrap items-center gap-2">
        {/* phone: jump straight to a column. The pills wrap instead of scrolling, so every
            column shows, and Closed takes the next line (page review). */}
        <div
          role="group"
          aria-label="Jump to a column"
          className="flex basis-full flex-wrap gap-1.5 md:hidden"
        >
          {columns.map((c) => (
            <button
              key={c.status}
              type="button"
              onClick={() =>
                columnRefs.current[c.status]?.scrollIntoView({
                  behavior: "smooth",
                  inline: "center",
                  block: "nearest",
                })
              }
              className="bg-card hover:bg-soft flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[13px] font-medium"
            >
              {LEAD_STATUS_LABEL[c.status]}
              <span className="text-mute tabular-nums">{c.total}</span>
            </button>
          ))}
        </div>
        <p className="text-mute hidden flex-1 text-[13px] md:block">
          {canEdit
            ? "Drag a card to change its status."
            : `Each column is a status your ${leads} are at.`}
        </p>
        <ActionMenu
          title={`Closed ${leads}`}
          items={closedItems}
          trigger={
            <button
              type="button"
              className="bg-card hover:bg-soft flex h-9 items-center gap-1.5 rounded-full pr-2.5 pl-3 text-[13px] font-semibold"
            >
              <CheckCircle2 aria-hidden className="size-4" />
              Closed
              <span className="bg-soft rounded-full px-2 text-xs tabular-nums">{closedNow}</span>
              <ChevronDown aria-hidden className="size-3.5" />
            </button>
          }
        />
      </div>

      <DndContext
        sensors={sensors}
        onDragStart={(e) => setDragging(String(e.active.id))}
        onDragCancel={() => setDragging(null)}
        onDragEnd={onDragEnd}
      >
        <div
          className={cn(
            // phone: one column at a time, swiped; wider: all four side by side
            "-mx-3 flex snap-x snap-mandatory scroll-px-3 [scrollbar-width:none] gap-2.5 overflow-x-auto px-3 pb-2",
            "md:mx-0 md:grid md:snap-none md:grid-cols-[repeat(4,minmax(210px,1fr))] md:items-start md:gap-3.5 md:px-0",
            fill && "md:min-h-0 md:flex-1 md:items-stretch md:pb-0",
          )}
        >
          {columns.map((col) => (
            <Column
              key={col.status}
              col={col}
              columnRef={(el) => {
                columnRefs.current[col.status] = el;
              }}
              hint={hint(col)}
              fill={fill}
            >
              {col.rows.length === 0 ? (
                <p className="border-bar2 text-mute rounded-2xl border-[1.5px] border-dashed px-3 py-[22px] text-center text-[13px]">
                  {col.status === LeadStatus.NEW
                    ? `No new ${leads} waiting`
                    : canEdit && !phone
                      ? "Drag a card here"
                      : "Nothing here"}
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {col.rows.map((lead) => {
                    const editable = canEdit && leadEditable(viewer, lead);
                    return (
                      <Card
                        key={lead.id}
                        lead={lead}
                        now={now}
                        movable={editable && !phone}
                        selected={openId === lead.id}
                        dimmed={dragging === lead.id}
                        onOpen={() => onOpen(lead.id)}
                        menu={
                          editable ? (
                            <ActionMenu
                              title={`Move ${lead.company}`}
                              items={cardItems(lead)}
                              trigger={
                                <button
                                  type="button"
                                  aria-label={`Move ${lead.company}`}
                                  className="bg-card hover:bg-shell grid size-7 shrink-0 place-items-center rounded-full"
                                >
                                  <MoreHorizontal aria-hidden className="size-3.5" />
                                </button>
                              }
                            />
                          ) : null
                        }
                        owner={
                          <OwnerControl
                            lead={lead}
                            viewer={viewer}
                            owners={canEdit ? owners : []}
                            showName={false}
                            onAssign={(ownerId, name) =>
                              startMove(async () => {
                                await changes.assign(lead, ownerId, name, viewer.id);
                              })
                            }
                          />
                        }
                      />
                    );
                  })}
                </ul>
              )}
              {col.total > col.rows.length && (
                <button
                  type="button"
                  onClick={() => onShowList(col.status)}
                  className="text-mute hover:text-ink px-1.5 pt-1 text-left text-[13px] font-semibold underline underline-offset-2"
                >
                  Showing {col.rows.length} of {col.total}. See them all in the list
                </button>
              )}
            </Column>
          ))}
        </div>
        <DragOverlay dropAnimation={null}>
          {activeLead ? (
            <div className="bg-soft flex rotate-[1.5deg] flex-col gap-2.5 rounded-2xl p-3 shadow-[0_18px_40px_rgb(0_0_0/0.18)]">
              <CardFace lead={activeLead} now={now} />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>

      {asking?.to === LeadStatus.NURTURE && (
        <NurtureDialog
          lead={asking.lead}
          busy={askBusy}
          errors={askErrors}
          onClose={() => setAsking(null)}
          onConfirm={(input) =>
            commit(asking.lead, { status: LeadStatus.NURTURE, ...input }, answered)
          }
        />
      )}
      {asking?.to === LeadStatus.DISQUALIFIED && (
        <DisqualifyDialog
          lead={asking.lead}
          busy={askBusy}
          error={askErrors.reason}
          onClose={() => setAsking(null)}
          onConfirm={(reason) =>
            commit(asking.lead, { status: LeadStatus.DISQUALIFIED, reason }, answered)
          }
        />
      )}
    </div>
  );
}

/** What a column's header says beside its count. */
function hint(col: LeadBoardColumn): React.ReactNode {
  if (col.status === LeadStatus.NEW && col.total > 0) {
    return col.overdue > 0 ? (
      <span className="text-danger inline-flex items-center gap-1 font-semibold">
        <AlertTriangle aria-hidden className="size-[13px]" />
        {col.overdue} overdue
      </span>
    ) : (
      "All on time"
    );
  }
  if (col.status === LeadStatus.CONTACTED && col.noNextStep > 0) {
    return `${col.noNextStep} with no next step`;
  }
  return null;
}

function Column({
  col,
  hint,
  columnRef,
  children,
  fill,
}: {
  col: LeadBoardColumn;
  hint: React.ReactNode;
  columnRef: (el: HTMLElement | null) => void;
  children: React.ReactNode;
  fill: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: col.status });
  const label = LEAD_STATUS_LABEL[col.status];
  return (
    <section
      ref={(el) => {
        setNodeRef(el);
        columnRef(el);
      }}
      aria-label={`${label}, ${col.total}`}
      className={cn(
        "bg-card flex min-h-[180px] w-[86%] shrink-0 snap-center flex-col gap-2 rounded-[24px] px-3 pt-3.5 pb-3 transition-shadow md:w-auto md:min-w-0",
        isOver && "shadow-[inset_0_0_0_2px_var(--ink)]",
        fill && "md:min-h-0",
      )}
    >
      <header className="flex min-h-[30px] items-center gap-2 px-1.5 pb-1.5">
        <h3 className="text-[15px] font-semibold">{label}</h3>
        <span className="bg-soft text-mute rounded-full px-2 py-px text-xs font-semibold tabular-nums">
          {col.total}
        </span>
        {hint && <span className="text-mute ml-auto text-[12.5px] whitespace-nowrap">{hint}</span>}
      </header>
      {fill ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2 md:-mx-1.5 md:overflow-y-auto md:px-1.5 md:pb-1">
          {children}
        </div>
      ) : (
        children
      )}
    </section>
  );
}

function CardFace({ lead, now }: { lead: LeadRow; now: Date }) {
  return (
    <>
      <span className="line-clamp-2 text-sm leading-[1.3] font-semibold">{lead.company}</span>
      <span className="text-mute -mt-1.5 truncate text-[12.5px]">
        {lead.contactName} · {channelLabel(lead.channel)}
      </span>
      <span className="flex flex-wrap items-center gap-1.5">
        <FitBadge lead={lead} />
        {(lead.status === LeadStatus.NEW || lead.status === LeadStatus.NURTURE) && (
          <ReplyChip lead={lead} now={now} />
        )}
      </span>
    </>
  );
}

function Card({
  lead,
  now,
  movable,
  selected,
  dimmed,
  onOpen,
  menu,
  owner,
}: {
  lead: LeadRow;
  now: Date;
  movable: boolean;
  selected: boolean;
  dimmed: boolean;
  onOpen: () => void;
  menu: React.ReactNode;
  owner: React.ReactNode;
}) {
  const { setNodeRef, listeners } = useDraggable({ id: lead.id, disabled: !movable });
  // The menu and owner buttons are not drag handles: pressing them must not pick the card up.
  const keep = (e: React.PointerEvent) => e.stopPropagation();
  return (
    <li
      ref={setNodeRef}
      {...(movable ? listeners : {})}
      onClick={(e) => {
        const target = e.target as HTMLElement;
        if (!e.currentTarget.contains(target)) return;
        if (target.closest("button, a, [role='menuitem']")) return;
        onOpen();
      }}
      className={cn(
        "bg-soft hover:bg-line relative flex flex-col gap-2.5 rounded-2xl p-3 transition-colors select-none",
        movable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer",
        selected && "shadow-[inset_0_0_0_2px_var(--ink)]",
        dimmed && "opacity-40",
      )}
    >
      <div className="flex items-start gap-2">
        <button
          type="button"
          onClick={onOpen}
          className="focus-visible:outline-ink min-w-0 flex-1 rounded-md text-left focus-visible:outline-2"
        >
          <span className="line-clamp-2 text-sm leading-[1.3] font-semibold">{lead.company}</span>
        </button>
        <span onPointerDown={keep}>{menu}</span>
      </div>
      <span className="text-mute -mt-1.5 truncate text-[12.5px]">
        {lead.contactName} · {channelLabel(lead.channel)}
      </span>
      <span className="flex items-center gap-1.5">
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <FitBadge lead={lead} />
          {(lead.status === LeadStatus.NEW || lead.status === LeadStatus.NURTURE) && (
            <ReplyChip lead={lead} now={now} />
          )}
        </span>
        <span onPointerDown={keep}>{owner}</span>
      </span>
    </li>
  );
}
