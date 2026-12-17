"use client";

import { useRef, type RefObject } from "react";
import { ArrowUpRight, Eye, ListChecks, MoreHorizontal, Plus, UserPlus } from "lucide-react";
import type { CommitteeRole } from "@prisma/client";

import { useVocabulary, useWord } from "@/components/industry/industry-provider";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import {
  KitMenu,
  KitMenuContent,
  KitMenuItem,
  KitMenuLabel,
  KitMenuSeparator,
  KitMenuTrigger,
} from "@/components/shared/kit-menu";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { COMMITTEE_ROLE_WEIGHT } from "@/modules/abm/service";
import type { CommitteeCell, PlanCell, StrategicRow } from "@/modules/abm/types";
import { KEY_COMMITTEE_ROLES } from "@/modules/pipeline/types";

/** Which part of the key account modal to show. */
export type ModalPanel = "committee" | "plan";

/** Opens the key account modal, on a panel, optionally straight into adding a person. */
export type OpenAccount = (id: string, panel?: ModalPanel, addPerson?: boolean) => void;

/**
 * The grid columns of the list, from the card's width: engagement shows from 1080px, the
 * columns from 860px; below that each row stacks. Without buying committees there is no
 * committee column.
 */
export const KEY_COLS = {
  on: "@min-[860px]/ka:grid-cols-[minmax(180px,1fr)_168px_144px_72px_92px_40px_34px] @min-[1080px]/ka:grid-cols-[minmax(200px,1fr)_176px_150px_108px_72px_92px_40px_34px]",
  off: "@min-[860px]/ka:grid-cols-[minmax(180px,1fr)_144px_72px_92px_40px_34px] @min-[1080px]/ka:grid-cols-[minmax(200px,1fr)_150px_108px_72px_92px_40px_34px]",
} as const;

/**
 * The four roles the score weighs as one bar, each segment as wide as its weight (economic
 * buyer 40, champion 30, technical buyer 20, procurement 10); held roles are ink. Decorative:
 * the button or text around it says the numbers.
 */
export function CoverageMeter({
  missing,
  onSoft = false,
  className,
}: {
  missing: readonly CommitteeRole[];
  /** Inside a --soft row the empty segments are white. */
  onSoft?: boolean;
  className?: string;
}) {
  const last = KEY_COMMITTEE_ROLES.length - 1;
  return (
    <span aria-hidden className={cn("flex h-2 min-w-0 flex-1 gap-0.5", className)}>
      {KEY_COMMITTEE_ROLES.map((r, i) => (
        <span
          key={r}
          data-held={!missing.includes(r) || undefined}
          style={{ flexGrow: Math.round(COMMITTEE_ROLE_WEIGHT[r] * 10) }}
          className={cn(
            "block h-full min-w-1 basis-0",
            i === 0 ? "rounded-l-full rounded-r-[2px]" : "rounded-[2px]",
            i === last && "rounded-r-full",
            !missing.includes(r) ? "bg-ink" : onSoft ? "bg-card" : "bg-line",
          )}
        />
      ))}
    </span>
  );
}

/** "No champion", "No economic buyer +2" or "All four roles mapped". */
export function useMissingHint() {
  const ROLE = useVocabulary().labels.committeeRole;
  return (missing: readonly CommitteeRole[]) =>
    missing.length === 0
      ? "All four roles mapped"
      : `No ${ROLE[missing[0]!].toLowerCase()}${missing.length > 1 ? ` +${missing.length - 1}` : ""}`;
}

/** The plan column's second line. */
export function usePlanHint() {
  const fmt = useFormat();
  return (p: PlanCell) =>
    p.overdue > 0
      ? `${p.overdue} overdue`
      : p.done < p.total
        ? p.nextDue
          ? `Next due ${fmt.day(p.nextDue)}`
          : "Next task has no date"
        : p.total
          ? "All tasks done"
          : "No tasks yet";
}

const CELL =
  "hover:bg-soft focus-visible:bg-soft -m-2 flex w-[calc(100%+16px)] min-w-0 flex-col gap-1.5 rounded-xl p-2 text-left transition-colors";

function CommitteeButton({
  row,
  cell,
  onOpen,
}: {
  row: StrategicRow;
  cell: CommitteeCell;
  onOpen: OpenAccount;
}) {
  const ROLE = useVocabulary().labels.committeeRole;
  const hint = useMissingHint();
  const missing = cell.missing.map((r) => ROLE[r].toLowerCase()).join(", ");
  return (
    <button
      type="button"
      onClick={() => onOpen(row.id, "committee")}
      title={cell.missing.length ? `Missing: ${missing}` : "All four roles mapped"}
      aria-label={`Buying committee ${cell.coverage}% covered${missing ? `, missing ${missing}` : ""}. Open the committee`}
      data-committee-cell
      className={CELL}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <CoverageMeter missing={cell.missing} onSoft />
        <b className="w-9 shrink-0 text-right text-[13px] tabular-nums">{cell.coverage}%</b>
      </span>
      <span className="text-mute truncate text-xs">{hint(cell.missing)}</span>
    </button>
  );
}

function PlanButton({ row, onOpen }: { row: StrategicRow; onOpen: OpenAccount }) {
  const w = useWord();
  const hint = usePlanHint();
  const p = row.plan;
  if (!p) {
    return (
      <button
        type="button"
        onClick={() => onOpen(row.id, "plan")}
        aria-label={`Write the ${w("account", { lower: true })} plan for ${row.name}`}
        data-plan-cell
        className="border-line text-mute hover:border-ink hover:text-ink inline-flex h-8 items-center gap-1.5 self-start rounded-full border-[1.5px] border-dashed px-3 text-[13px] font-semibold transition-colors"
      >
        <Plus aria-hidden className="size-3.5" />
        Write plan
      </button>
    );
  }
  const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
  return (
    <button
      type="button"
      onClick={() => onOpen(row.id, "plan")}
      aria-label={`${w("account")} plan: ${p.done} of ${p.total} tasks done${p.overdue ? `, ${p.overdue} overdue` : ""}. Open the plan`}
      data-plan-cell
      className={CELL}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <span aria-hidden className="bg-card block h-1.5 min-w-0 flex-1 overflow-hidden rounded-full">
          <span className="bg-ink block h-full rounded-full" style={{ width: `${pct}%` }} />
        </span>
        <b className="w-9 shrink-0 text-right text-[13px] tabular-nums">
          {p.done}/{p.total}
        </b>
      </span>
      <span
        className={cn("truncate text-xs", p.overdue ? "text-danger font-semibold" : "text-mute")}
      >
        {hint(p)}
      </span>
    </button>
  );
}

/** One key account: a --soft row on the white card; it stacks below 860px of card width. */
export function KeyAccountRow({
  row,
  committeeOn,
  canEdit,
  onOpen,
}: {
  row: StrategicRow;
  committeeOn: boolean;
  /** May add people to committees (records.edit). */
  canEdit: boolean;
  onOpen: OpenAccount;
}) {
  const w = useWord();
  const fmt = useFormat();
  const TIER = useVocabulary().labels.tier;
  const opener = useRef<HTMLButtonElement>(null);
  const where = [row.sectorName, row.city].filter(Boolean).join(" · ");

  return (
    <div
      data-key-account={row.name}
      onClick={(e) => {
        // A click anywhere on the row opens it; its buttons and links do their own thing.
        if ((e.target as Element).closest("button, a, [role='menu']")) return;
        onOpen(row.id);
      }}
      className={cn(
        "bg-soft hover:bg-line grid min-h-[68px] cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-3 rounded-2xl px-3.5 py-3 text-sm transition-colors @min-[860px]/ka:px-[18px] @min-[860px]/ka:py-2.5",
        committeeOn ? KEY_COLS.on : KEY_COLS.off,
      )}
    >
      <span className="col-start-1 row-start-1 flex min-w-0 items-center gap-3 @min-[860px]/ka:col-start-auto @min-[860px]/ka:row-start-auto">
        <EntityAvatar name={row.name} size={32} className="bg-card shrink-0" />
        <button
          ref={opener}
          type="button"
          onClick={() => onOpen(row.id)}
          aria-label={`${row.name}, ${TIER[row.tier]}. Open`}
          className="min-w-0 text-left"
        >
          <span className="block truncate font-semibold">{row.name}</span>
          {where && <span className="text-mute block truncate text-xs">{where}</span>}
        </button>
      </span>

      <span
        className={cn(
          "col-span-2 row-start-2 grid min-w-0 items-start gap-x-5 gap-y-3 @min-[860px]/ka:contents",
          committeeOn ? "grid-cols-2" : "grid-cols-1",
        )}
      >
        {committeeOn && (
          <span className="min-w-0">
            {row.committee ? (
              <CommitteeButton row={row} cell={row.committee} onOpen={onOpen} />
            ) : (
              <span className="text-mute text-xs">No open {w("deal", { lower: true })}</span>
            )}
          </span>
        )}
        <span className="flex min-w-0 flex-col">
          <PlanButton row={row} onOpen={onOpen} />
        </span>
        <span className="hidden min-w-0 items-center gap-2 @min-[1080px]/ka:flex">
          <span
            role="img"
            aria-label={`Engagement ${row.engagementScore} of 100`}
            className="bg-card block h-1.5 min-w-0 flex-1 overflow-hidden rounded-full"
          >
            <span
              className="bg-ink block h-full rounded-full"
              style={{ width: `${Math.max(0, Math.min(100, row.engagementScore))}%` }}
            />
          </span>
          <span className="w-6 text-right text-[13px] tabular-nums">{row.engagementScore}</span>
        </span>
        <span
          className="hidden justify-self-end text-right tabular-nums @min-[860px]/ka:block"
          title={fmt.money(row.arr)}
        >
          {fmt.moneyCompact(row.arr)}
        </span>
        <span
          className="hidden justify-self-end text-right tabular-nums @min-[860px]/ka:block"
          title={fmt.money(row.pipeline)}
        >
          {fmt.moneyCompact(row.pipeline)}
        </span>
        <span className="hidden justify-self-center @min-[860px]/ka:block" title={row.owner}>
          <EntityAvatar name={row.owner} size={24} className="bg-card" />
          <span className="sr-only">Owner {row.owner}</span>
        </span>
        <span
          className={cn(
            "text-mute flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs tabular-nums @min-[860px]/ka:hidden",
            committeeOn && "col-span-2",
          )}
        >
          <span>
            <b className="text-ink font-bold">{fmt.moneyCompact(row.arr)}</b> ARR
          </span>
          <span>
            <b className="text-ink font-bold">{fmt.moneyCompact(row.pipeline)}</b> open{" "}
            {w("pipeline", { lower: true })}
          </span>
          <span>
            Engagement <b className="text-ink font-bold">{row.engagementScore}</b>
          </span>
          <span className="flex-1" />
          <span className="text-ink inline-flex items-center gap-1.5" title={row.owner}>
            <EntityAvatar name={row.owner} size={24} className="bg-card" />
            <span className="sr-only">Owner {row.owner}</span>
          </span>
        </span>
      </span>

      <span className="col-start-2 row-start-1 self-start @min-[860px]/ka:col-start-auto @min-[860px]/ka:row-start-auto @min-[860px]/ka:self-center">
        <RowMenu
          row={row}
          committeeOn={committeeOn}
          canEdit={canEdit}
          onOpen={onOpen}
          opener={opener}
        />
      </span>
    </div>
  );
}

function RowMenu({
  row,
  committeeOn,
  canEdit,
  onOpen,
  opener,
}: {
  row: StrategicRow;
  committeeOn: boolean;
  canEdit: boolean;
  onOpen: OpenAccount;
  /** The row's name button: the modal hands focus back to it when it closes. */
  opener: RefObject<HTMLButtonElement | null>;
}) {
  const w = useWord();
  const account = w("account", { lower: true });
  const handoff = useRef(false);
  // The menu closes as the modal opens: focus moves to the row first, so the modal returns there.
  const openHere: OpenAccount = (id, panel, add) => {
    handoff.current = true;
    opener.current?.focus();
    onOpen(id, panel, add);
  };
  return (
    <KitMenu>
      <KitMenuTrigger
        aria-label={`Actions for ${row.name}`}
        className="bg-card hover:bg-shell grid size-[34px] place-items-center rounded-full transition-colors"
      >
        <MoreHorizontal aria-hidden className="size-4" />
      </KitMenuTrigger>
      <KitMenuContent
        onCloseAutoFocus={(e) => {
          if (handoff.current) e.preventDefault();
          handoff.current = false;
        }}
      >
        <KitMenuLabel>{row.name}</KitMenuLabel>
        <KitMenuItem icon={Eye} onSelect={() => openHere(row.id)}>
          Open
        </KitMenuItem>
        {committeeOn && canEdit && row.committee && (
          <KitMenuItem
            icon={UserPlus}
            hint={`On ${row.committee.dealName}`}
            onSelect={() => openHere(row.id, "committee", true)}
          >
            Add a person to the committee
          </KitMenuItem>
        )}
        <KitMenuItem icon={ListChecks} onSelect={() => openHere(row.id, "plan")}>
          {row.plan ? `Open the ${account} plan` : `Write the ${account} plan`}
        </KitMenuItem>
        <KitMenuSeparator />
        <KitMenuItem icon={ArrowUpRight} href={`/accounts/${encodeURIComponent(row.id)}`}>
          Open the full {account} record
        </KitMenuItem>
      </KitMenuContent>
    </KitMenu>
  );
}
