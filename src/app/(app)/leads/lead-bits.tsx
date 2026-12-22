"use client";

/**
 * Pieces the leads list ("Respond first") and the status board share (page review of 16 Dec
 * 2026): the first-reply chip, fit and status pills, the owner picker, the row and card menus
 * (a bottom sheet on a phone), the nurture and disqualify dialogs, and quick changes with Undo.
 */

import { useMemo, useState, useSyncExternalStore, type ReactElement } from "react";
import { Dialog as SheetPrimitive } from "radix-ui";
import {
  AlarmClock,
  AlertTriangle,
  Building2,
  CalendarDays,
  Check,
  Clock,
  FileText,
  Globe,
  Inbox,
  Mail,
  Megaphone,
  MessageCircle,
  MessageSquare,
  MessagesSquare,
  Newspaper,
  PenLine,
  Phone,
  Plug,
  Plus,
  Share2,
  Ticket,
  Upload,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { Grade, LeadChannel, LeadStatus, type Role } from "@prisma/client";

import { useWord } from "@/components/industry/industry-provider";
import { notify } from "@/components/feedback/notify";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { useFormat } from "@/components/shared/organisation-locale";
import { PillField } from "@/components/shared/pill-field";
import { GradeBadge, Pill } from "@/components/shared/pills";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { mayAssignTo } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import {
  assignLeadAction,
  bulkLeadsAction,
  moveLeadAction,
  undoLeadChangesAction,
} from "@/modules/pipeline/actions";
import { CHANNEL_LABEL } from "@/modules/pipeline/intake/types";
import { defaultRevisitDate } from "@/modules/pipeline/nurture";
import {
  canEditLead,
  leadMoveBlock,
  replyByAt,
  replyState,
  shortDuration,
} from "@/modules/pipeline/service";
import {
  DISQUALIFY_REASONS,
  LEAD_STATUS_LABEL,
  type LeadBulkAction,
  type LeadRow,
} from "@/modules/pipeline/types";

import { LeadReach } from "./lead-reach";
import { RejectReasonPicker, useRejectReason } from "./reject-reason";

// ---------- who is looking, and the clock ----------

/** The signed-in user, as much as the list needs to know what they may change. */
export type Viewer = { id: string; role: Role; reportIds: readonly string[] | null };

/** Whether the viewer may change this lead from a row, a card or the bulk bar. */
export function leadEditable(viewer: Viewer, lead: Pick<LeadRow, "ownerId" | "status">): boolean {
  return canEditLead(viewer, lead) && leadMoveBlock(lead.status) === null;
}

/** Whether the viewer may make themself the lead's owner. */
export function mayTake(viewer: Viewer, lead: Pick<LeadRow, "ownerId" | "status">): boolean {
  if (!leadEditable(viewer, lead) || lead.ownerId === viewer.id) return false;
  return lead.ownerId === null || mayAssignTo(viewer, viewer.id);
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

// The phone layout (the lists' own breakpoint): menus open as bottom sheets, cards do not drag.
const PHONE = "(max-width: 767px)";
function subscribePhone(onChange: () => void) {
  const mq = window.matchMedia(PHONE);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
export function usePhone(): boolean {
  return useSyncExternalStore(
    subscribePhone,
    () => window.matchMedia(PHONE).matches,
    () => false,
  );
}

// One shared tick for every countdown on the page.
const ticks = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
function subscribeClock(onTick: () => void) {
  ticks.add(onTick);
  timer ??= setInterval(() => ticks.forEach((t) => t()), 20_000);
  return () => {
    ticks.delete(onTick);
    if (ticks.size === 0 && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}
/**
 * The time to the minute, moving on while the page is open, so reply-by countdowns stay true.
 * While the page hydrates it is the server's time, so both render the same words.
 */
export function useNow(serverNow: number): Date {
  const minute = useSyncExternalStore(
    subscribeClock,
    () => Math.floor(Date.now() / 60_000),
    () => Math.floor(serverNow / 60_000),
  );
  return useMemo(() => new Date(minute * 60_000), [minute]);
}

// ---------- pills and chips ----------

const CHANNEL_ICON: Partial<Record<LeadChannel, LucideIcon>> = {
  MANUAL: PenLine,
  WEB_FORM: Globe,
  WEB: Globe,
  EMAIL: Mail,
  SMS: MessageSquare,
  API: Plug,
  WHATSAPP: MessageCircle,
  FACEBOOK: Share2,
  INSTAGRAM: Share2,
  LINKEDIN: Share2,
  X: Share2,
  TIKTOK: Share2,
  ADS: Megaphone,
  CHAT: MessagesSquare,
  PHONE: Phone,
  EVENT: Ticket,
  REFERRAL: Users,
  IMPORT: Upload,
  CALENDAR: CalendarDays,
  TENDER: FileText,
  NEWS: Newspaper,
  REGISTRY: Building2,
};

/** The icon for how a lead came in. */
export function ChannelGlyph({ channel, className }: { channel: LeadChannel; className?: string }) {
  const Icon = CHANNEL_ICON[channel] ?? Inbox;
  return <Icon aria-hidden className={className} />;
}

/** "By hand" reads better than "Added by hand" in a narrow cell. */
export function channelLabel(channel: LeadChannel): string {
  return channel === LeadChannel.MANUAL ? "By hand" : CHANNEL_LABEL[channel];
}

/** Fit: "Gold · 58", or "Not scored" until the fit rules have run. Sits on a soft row or card. */
export function FitBadge({ lead }: { lead: Pick<LeadRow, "grade" | "fitScore"> }) {
  if (lead.grade && lead.fitScore !== null && lead.fitScore !== undefined) {
    const soft = lead.grade === Grade.SILVER || lead.grade === Grade.BRONZE;
    return (
      <GradeBadge
        grade={lead.grade}
        score={lead.fitScore}
        className={soft ? "bg-card" : undefined}
      />
    );
  }
  return <Pill className="bg-card text-mute">Not scored</Pill>;
}

const CLOSED_ICON: Partial<Record<LeadStatus, LucideIcon>> = {
  CONVERTED: Check,
  DISQUALIFIED: X,
  NURTURE: AlarmClock,
};

/** The lead's status; closed ones are quiet. */
export function StatusPill({ status }: { status: LeadStatus }) {
  const Icon = CLOSED_ICON[status];
  const closed = status === LeadStatus.CONVERTED || status === LeadStatus.DISQUALIFIED;
  return (
    <span
      className={cn(
        "bg-card inline-flex h-[26px] items-center gap-1.5 rounded-full px-2.5 text-[12.5px] font-medium whitespace-nowrap shadow-[inset_0_0_0_1px_var(--line)]",
        closed && "text-mute",
      )}
    >
      {Icon ? (
        <Icon aria-hidden className="size-[13px]" />
      ) : (
        <span
          aria-hidden
          className={cn(
            "size-[7px] rounded-full",
            status === LeadStatus.NEW ? "bg-ink" : "border-ink border-[1.5px]",
          )}
        />
      )}
      {LEAD_STATUS_LABEL[status]}
    </span>
  );
}

const CHIP =
  "inline-flex h-[26px] items-center gap-[5px] rounded-full px-2.5 text-[12.5px] font-semibold whitespace-nowrap tabular-nums";
const QUIET =
  "text-mute inline-flex items-center gap-[5px] text-[12.5px] whitespace-nowrap tabular-nums";

/** Dates come over the wire from the server; make sure they are Dates before doing sums. */
function clockOf(lead: LeadRow) {
  const at = (d: Date | string | null | undefined) => (d ? new Date(d) : null);
  return {
    status: lead.status,
    createdAt: new Date(lead.createdAt),
    slaDueAt: at(lead.slaDueAt),
    firstTouchAt: at(lead.firstTouchAt),
    revisitAt: at(lead.revisitAt),
  };
}

/**
 * The first-reply cell: how long until the reply is due (solid in the last hour), how long it
 * is overdue (red), when a nurtured lead comes back, or how fast it was answered.
 */
export function ReplyChip({ lead, now }: { lead: LeadRow; now: Date }) {
  const fmt = useFormat();
  const clock = clockOf(lead);
  const s = replyState(clock, now);
  const by = `Reply by ${fmt.dateTime(replyByAt(clock))}`;
  if (s.kind === "overdue") {
    return (
      <span title={by} className={cn(CHIP, "text-danger shadow-[inset_0_0_0_1.5px_currentColor]")}>
        <AlertTriangle aria-hidden className="size-[13px]" />
        Overdue {shortDuration(s.minutes)}
      </span>
    );
  }
  if (s.kind === "due") {
    return (
      <span
        title={by}
        className={cn(
          CHIP,
          s.soon ? "bg-ink text-shell" : "bg-card shadow-[inset_0_0_0_1px_var(--line)]",
        )}
      >
        <Clock aria-hidden className="size-[13px]" />
        Due in {shortDuration(s.minutes)}
      </span>
    );
  }
  if (s.kind === "revisit") {
    return (
      <span title={`Comes back on ${fmt.date(s.at)}`} className={QUIET}>
        <AlarmClock aria-hidden className="size-[13px]" />
        Revisit {fmt.date(s.at, { year: false })}
      </span>
    );
  }
  if (s.kind === "replied") {
    return (
      <span className={QUIET}>
        <Check aria-hidden className="size-[13px]" />
        Replied in {shortDuration(s.minutes)}
      </span>
    );
  }
  return (
    <span className={QUIET} title="No first reply recorded">
      -
    </span>
  );
}

// ---------- menus: a dropdown, or a bottom sheet on a phone ----------

export type MenuItem =
  | {
      label: string;
      icon?: LucideIcon;
      onSelect: () => void;
      /** A radio-like pick, e.g. the current owner. */
      checked?: boolean;
      hint?: string;
      avatar?: string;
      /** Shown but not pickable, e.g. "Nothing closed yet". */
      disabled?: boolean;
    }
  | "separator";

/**
 * A short menu of actions: a dropdown on a wide screen, a bottom sheet on a phone (design
 * system, "Menus"). Esc closes either, and focus goes back to the button that opened it.
 */
export function ActionMenu({
  title,
  items,
  trigger,
  align = "end",
}: {
  /** Says what the menu is about, e.g. "Owner of Kafue Grain". */
  title: string;
  items: MenuItem[];
  trigger: ReactElement;
  align?: "start" | "end";
}) {
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  if (phone) {
    return (
      <SheetPrimitive.Root open={open} onOpenChange={setOpen}>
        <SheetPrimitive.Trigger asChild>{trigger}</SheetPrimitive.Trigger>
        <SheetPrimitive.Portal>
          <SheetPrimitive.Overlay className="data-[state=open]:animate-in data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/30" />
          <SheetPrimitive.Content className="bg-card text-ink data-[state=open]:animate-in data-[state=open]:slide-in-from-bottom fixed inset-x-0 bottom-0 z-50 max-h-[80dvh] overflow-y-auto rounded-t-[28px] p-3 pb-[max(14px,env(safe-area-inset-bottom))] shadow-[0_-18px_48px_rgb(0_0_0/0.16)] outline-none">
            <span aria-hidden className="bg-bar2 mx-auto mb-2 block h-1 w-10 rounded-full" />
            <SheetPrimitive.Title className="text-mute truncate px-3 pt-1 pb-2 text-[13px] font-semibold">
              {title}
            </SheetPrimitive.Title>
            <SheetPrimitive.Description className="sr-only">Pick one</SheetPrimitive.Description>
            <div className="flex flex-col">
              {items.map((item, i) =>
                item === "separator" ? (
                  <hr key={`sep-${i}`} className="border-line my-1.5" />
                ) : (
                  <button
                    key={item.label}
                    type="button"
                    disabled={item.disabled}
                    onClick={() => {
                      setOpen(false);
                      // after the sheet has closed, so a dialog it opens gets the focus
                      setTimeout(item.onSelect, 0);
                    }}
                    className="hover:bg-soft focus-visible:bg-soft disabled:text-mute flex min-h-12 items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-medium outline-none disabled:hover:bg-transparent"
                  >
                    <MenuGlyph item={item} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{item.label}</span>
                      {item.hint && (
                        <span className="text-mute block text-xs font-normal">{item.hint}</span>
                      )}
                    </span>
                    {item.checked && <Check aria-label="Current" className="size-4" />}
                  </button>
                ),
              )}
            </div>
          </SheetPrimitive.Content>
        </SheetPrimitive.Portal>
      </SheetPrimitive.Root>
    );
  }
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        className="bg-card text-ink max-h-80 w-64 overflow-y-auto rounded-[18px] border-0 p-2 shadow-[0_18px_48px_rgb(0_0_0/0.16)]"
      >
        <DropdownMenuLabel className="text-mute truncate px-3 pt-1.5 pb-1 text-xs font-semibold">
          {title}
        </DropdownMenuLabel>
        {items.map((item, i) =>
          item === "separator" ? (
            <DropdownMenuSeparator key={`sep-${i}`} className="bg-line my-1.5" />
          ) : (
            <DropdownMenuItem
              key={item.label}
              disabled={item.disabled}
              onSelect={item.onSelect}
              className="focus:bg-soft gap-2.5 rounded-2xl px-3 py-2.5 text-sm font-medium"
            >
              <MenuGlyph item={item} />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{item.label}</span>
                {item.hint && (
                  <span className="text-mute block text-xs font-normal">{item.hint}</span>
                )}
              </span>
              {item.checked && <Check aria-label="Current" className="size-4" />}
            </DropdownMenuItem>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function MenuGlyph({ item }: { item: Exclude<MenuItem, "separator"> }) {
  if (item.avatar) return <EntityAvatar name={item.avatar} size={24} />;
  if (item.icon) return <item.icon aria-hidden className="size-4 shrink-0" />;
  return null;
}

// ---------- the owner ----------

/**
 * The owner's face and first name; a manager clicks it to hand the lead to someone, a rep to
 * take an unassigned one. Read-only when the viewer may not change the lead.
 */
export function OwnerControl({
  lead,
  viewer,
  owners,
  onAssign,
  showName = true,
}: {
  lead: LeadRow;
  viewer: Viewer;
  /** People a manager may hand leads to; empty for a rep. */
  owners: { id: string; name: string }[];
  onAssign: (ownerId: string | null, name: string | null) => void;
  showName?: boolean;
}) {
  const editable = leadEditable(viewer, lead);
  const items: MenuItem[] = [];
  if (editable && owners.length > 0) {
    for (const o of owners) {
      items.push({
        label: o.name,
        avatar: o.name,
        hint: o.id === viewer.id ? "You" : undefined,
        checked: o.id === lead.ownerId,
        onSelect: () => o.id !== lead.ownerId && onAssign(o.id, o.name),
      });
    }
    if (lead.ownerId) {
      items.push("separator", { label: "Unassign", icon: X, onSelect: () => onAssign(null, null) });
    }
  } else if (mayTake(viewer, lead)) {
    items.push({ label: "Assign to me", icon: Plus, onSelect: () => onAssign(viewer.id, null) });
  }

  const face = lead.owner ? (
    <>
      <EntityAvatar name={lead.owner} size={24} className="bg-card" />
      {showName && (
        <span data-owner-name className="min-w-0 truncate">
          {firstName(lead.owner)}
        </span>
      )}
    </>
  ) : (
    <>
      <span
        aria-hidden
        className="border-bar2 text-mute grid size-6 shrink-0 place-items-center rounded-full border-[1.5px] border-dashed"
      >
        <Plus className="size-3" />
      </span>
      {showName && (
        <span data-owner-name className="min-w-0 truncate">
          {items.length ? "Assign" : "Unassigned"}
        </span>
      )}
    </>
  );
  const shape =
    "inline-flex h-8 max-w-full min-w-0 items-center gap-2 rounded-full pr-2.5 pl-1 text-[13.5px] font-medium";
  if (items.length === 0) {
    return (
      <span className={cn(shape, !lead.owner && "text-mute")} title={lead.owner ?? "Unassigned"}>
        {face}
      </span>
    );
  }
  return (
    <ActionMenu
      title={`Owner of ${lead.company}`}
      items={items}
      align="start"
      trigger={
        <button
          type="button"
          aria-label={
            lead.owner
              ? `Owner: ${lead.owner}. Change the owner of ${lead.company}`
              : `Assign an owner to ${lead.company}`
          }
          title={lead.owner ?? "Assign"}
          className={cn(shape, "hover:bg-card", !lead.owner && "text-mute hover:text-ink")}
        >
          {face}
        </button>
      }
    />
  );
}

// ---------- dialogs ----------

/** Nurture asks when to come back (and why); the lead leaves the list until then. */
export function NurtureDialog({
  lead,
  busy,
  errors,
  onConfirm,
  onClose,
}: {
  lead: Pick<LeadRow, "company">;
  busy: boolean;
  errors: Record<string, string>;
  onConfirm: (input: { revisitDate: string; reason: string }) => void;
  onClose: () => void;
}) {
  const [revisitDate, setRevisitDate] = useState(() => defaultRevisitDate());
  const [reason, setReason] = useState("");
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Nurture ${lead.company}?`}
      description="It leaves the list and comes back on the date below with a task for its owner, or sooner if the person writes back."
      actionLabel="Park it"
      busyLabel="Parking"
      icon={AlarmClock}
      busy={busy}
      onConfirm={() => onConfirm({ revisitDate, reason })}
    >
      <PillField
        name="revisitDate"
        type="date"
        label="Come back on"
        value={revisitDate}
        onChange={(e) => setRevisitDate(e.target.value)}
        error={errors.revisitDate}
      />
      <PillField
        name="reason"
        label="Why (optional)"
        maxLength={300}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        error={errors.reason}
        help="For example: budget opens in April."
      />
    </ConfirmDialog>
  );
}

/** Disqualify asks why: one of a short list, or a few words of the user's own. */
export function DisqualifyDialog({
  lead,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  lead: Pick<LeadRow, "company">;
  busy: boolean;
  error: string | undefined;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const reason = useRejectReason();
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Disqualify ${lead.company}?`}
      description="It moves to Closed with the reason you pick. You can move it back later."
      actionLabel="Disqualify"
      busyLabel="Disqualifying"
      icon={X}
      busy={busy}
      actionDisabled={!reason.value}
      onConfirm={() => onConfirm(reason.value)}
    >
      <RejectReasonPicker state={reason} reasons={DISQUALIFY_REASONS} />
      {error && (
        <p role="alert" className="text-danger mt-2 text-sm">
          {error}
        </p>
      )}
    </ConfirmDialog>
  );
}

/** Message a lead without leaving the list: the drawer's Reach out, in a dialog. */
export function ReachDialog({ lead, onClose }: { lead: LeadRow; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="bg-card text-ink max-h-[90dvh] w-[calc(100vw-24px)] max-w-[520px] overflow-y-auto rounded-[28px] p-5 sm:max-w-[520px]">
        <DialogTitle className="text-xl font-semibold">
          Message {firstName(lead.contactName)}
        </DialogTitle>
        <DialogDescription className="text-mute -mt-2 text-sm">
          {lead.company}. What you send is kept on the lead.
        </DialogDescription>
        <LeadReach leadId={lead.id} />
      </DialogContent>
    </Dialog>
  );
}

// ---------- quick changes, each with Undo ----------

type Fields = Record<string, string>;

/**
 * Moves, owner changes and bulk changes from the list and the board. Each success says what
 * changed with Undo (for 10 minutes, the server checks); a failure says why. A move that needs
 * more (a revisit date, a reason) hands its field errors back to the dialog that asked.
 */
export function useLeadChanges() {
  const w = useWord();
  const many = w("lead", { plural: true, lower: true });
  const one = w("lead", { lower: true });

  async function undo(ids: string[]) {
    const res = await undoLeadChangesAction({ ids });
    if (!res.ok) return void notify.error(res.error.message);
    if (res.data.undone.length === 0) {
      notify.error("That change can no longer be undone.");
    } else {
      notify.success("Change undone");
    }
  }
  function done(message: string, ids: string[]) {
    notify.success(message, { action: { label: "Undo", onClick: () => void undo(ids) } });
  }

  return {
    /** Null when the lead moved; the field errors when the input needs fixing. */
    async move(
      lead: Pick<LeadRow, "id" | "company">,
      input: Fields & { status: LeadStatus },
    ): Promise<Fields | null> {
      const res = await moveLeadAction(lead.id, input);
      if (res.ok) {
        const to = res.data.status;
        done(
          to === LeadStatus.CONTACTED
            ? `${lead.company} marked as contacted`
            : to === LeadStatus.NURTURE
              ? `${lead.company} parked for nurture`
              : to === LeadStatus.DISQUALIFIED
                ? `${lead.company} disqualified`
                : `${lead.company} moved to ${LEAD_STATUS_LABEL[to]}`,
          [lead.id],
        );
        return null;
      }
      if (res.error.fields) return res.error.fields;
      notify.error(res.error.message);
      return {};
    },
    async assign(
      lead: Pick<LeadRow, "id" | "company">,
      ownerId: string | null,
      name: string | null,
      viewerId: string,
    ): Promise<boolean> {
      const res = await assignLeadAction(lead.id, { ownerId: ownerId ?? "" });
      if (!res.ok) {
        notify.error(res.error.message);
        return false;
      }
      done(
        ownerId === null
          ? `${lead.company} is unassigned`
          : ownerId === viewerId
            ? `${lead.company} assigned to you`
            : `${lead.company} assigned to ${name ?? "them"}`,
        [lead.id],
      );
      return true;
    },
    async bulk(ids: string[], action: LeadBulkAction): Promise<boolean> {
      const res = await bulkLeadsAction({ ids, action });
      if (!res.ok) {
        notify.error(res.error.message);
        return false;
      }
      const { changed, unchanged, skipped } = res.data;
      const count = (n: number) => `${n} ${n === 1 ? one : many}`;
      const rest = [
        unchanged
          ? `${count(unchanged)} already ${action === "assign_me" ? "yours" : "past New"}`
          : "",
        skipped ? `${count(skipped)} you cannot change` : "",
      ]
        .filter(Boolean)
        .join(", ");
      if (changed.length === 0) {
        notify.info(`Nothing changed${rest ? `: ${rest}` : ""}.`);
        return true;
      }
      done(
        `${count(changed.length)} ${action === "assign_me" ? "assigned to you" : "marked as contacted"}${rest ? ` (${rest})` : ""}`,
        changed,
      );
      return true;
    },
  };
}
