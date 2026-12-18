"use client";

import { useState, type Dispatch, type SetStateAction } from "react";
import { useRouter } from "next/navigation";
import type { CaseSeverity } from "@prisma/client";
import { AlertTriangle, Check, ChevronDown, Clock, Info, Pencil, Search, Send, Users } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { useWord } from "@/components/industry/industry-provider";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import {
  KitMenu,
  KitMenuContent,
  KitMenuLabel,
  KitMenuRadioGroup,
  KitMenuRadioItem,
  KitMenuSeparator,
  KitMenuTrigger,
} from "@/components/shared/kit-menu";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { SEVERITY_LABEL } from "@/modules/cases/types";
import {
  deleteDraftAction,
  renewContractAction,
  resendLinkAction,
} from "@/modules/contracts/actions";
import {
  holdsRenewal,
  renewalStage,
  renewalValues,
  signedCount,
  signerToRemind,
} from "@/modules/contracts/service";
import type {
  RenewalCaseView,
  RenewalDraftView,
  RenewalItem,
} from "@/modules/contracts/types";

export const nDays = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
export const firstName = (name: string) => name.split(" ")[0] ?? name;
/** "a deal", "an engagement". */
export const withArticle = (word: string) => `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word}`;

// ---------- chips (time left, cases, renewal) ----------

export const CHIP =
  "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap tabular-nums [&_svg]:size-3.5 [&_svg]:shrink-0";
export const CHIP_PLAIN = "bg-card shadow-[inset_0_0_0_1px_var(--line)]";
const CHIP_LATE = "bg-card text-danger shadow-[inset_0_0_0_1.5px_currentColor]";

type Timed = Pick<RenewalItem, "days" | "bucket" | "stage" | "endDate">;

/**
 * Time left, by the 90/60/30 day marks: lapsed in red, within 30 days solid black, 31 to 60
 * outlined, further out (or already renewed) quiet. Never colour alone: the words say it.
 */
export function LeftChip({
  item,
  long = false,
  className,
}: {
  item: Timed;
  long?: boolean;
  className?: string;
}) {
  const fmt = useFormat();
  const d = item.days;
  if (d < 0) {
    return (
      <span className={cn(CHIP, CHIP_LATE, className)} title={`Ended ${fmt.day(item.endDate)}`}>
        <AlertTriangle aria-hidden />
        Ended {nDays(-d)} ago
      </span>
    );
  }
  const done = item.stage === "signed";
  const text = d === 0 ? "Ends today" : long ? `Ends in ${nDays(d)}` : `${nDays(d)} left`;
  const tone =
    done || item.bucket === "90"
      ? cn(CHIP_PLAIN, "text-mute font-medium")
      : item.bucket === "30"
        ? "bg-ink text-shell"
        : "bg-card shadow-[inset_0_0_0_1.5px_var(--ink)]";
  return (
    <span className={cn(CHIP, tone, className)} title={`Ends ${fmt.day(item.endDate)}`}>
      {item.bucket === "30" && !done && <Clock aria-hidden />}
      {text}
    </span>
  );
}

/** The most severe open case and how many more; high and critical ones in red. */
export function CaseChip({
  cases,
  className,
}: {
  cases: readonly RenewalCaseView[];
  className?: string;
}) {
  const top = cases[0];
  if (!top) return null;
  const more = cases.length - 1;
  const hold = holdsRenewal(top.severity);
  const Icon = hold ? AlertTriangle : Info;
  return (
    <span
      className={cn(CHIP, hold ? CHIP_LATE : cn(CHIP_PLAIN, "font-medium"), className)}
      title={top.subject}
    >
      <Icon aria-hidden />
      {SEVERITY_LABEL[top.severity]} case{more ? ` +${more}` : ""}
      <span className="sr-only">: {top.subject}</span>
    </span>
  );
}

export function SeverityPill({ severity }: { severity: CaseSeverity }) {
  const hold = holdsRenewal(severity);
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-xs font-semibold whitespace-nowrap [&_svg]:size-3",
        hold ? CHIP_LATE : CHIP_PLAIN,
      )}
    >
      {hold && <AlertTriangle aria-hidden />}
      {SEVERITY_LABEL[severity]}
    </span>
  );
}

/** Where the renewal has got: Draft, "1 of 2 signed", Signed (solid) or Not started. */
export function RenewalPill({ item }: { item: Pick<RenewalItem, "stage" | "renewal"> }) {
  const r = item.renewal;
  if (item.stage === "draft") {
    return (
      <span className={cn(CHIP, CHIP_PLAIN, "font-medium")}>
        <Pencil aria-hidden />
        Draft
      </span>
    );
  }
  if (item.stage === "out") {
    const n = r ? signedCount(r.signers) : 0;
    return (
      <span className={cn(CHIP, CHIP_PLAIN, "font-medium")}>
        <Send aria-hidden />
        {n && r ? `${n} of ${r.signers.length} signed` : "Out for signature"}
      </span>
    );
  }
  if (item.stage === "signed") {
    return (
      <span className={cn(CHIP, "bg-ink text-shell")}>
        <Check aria-hidden />
        Signed
      </span>
    );
  }
  return <span className={cn(CHIP, CHIP_PLAIN, "text-mute font-medium")}>Not started</span>;
}

/** "today", "yesterday" or "3 Dec" (with the year when it is not this one), in the org's zone. */
export function useWhen() {
  const fmt = useFormat();
  return (at: string) => {
    const now = new Date();
    const day = fmt.isoDate(at);
    const today = fmt.isoDate(now);
    if (day === today) return "today";
    if (day === fmt.isoDate(new Date(now.getTime() - 86_400_000))) return "yesterday";
    return fmt.date(at, { year: day.slice(0, 4) !== today.slice(0, 4) });
  };
}

// ---------- toolbar pieces ----------

export function RenewalSearch({
  value,
  onChange,
  onCard = false,
}: {
  value: string;
  onChange: (v: string) => void;
  /** On the grey page (the board) the box is white; on a white card it is grey. */
  onCard?: boolean;
}) {
  const w = useWord();
  return (
    <label
      className={cn(
        "text-mute focus-within:border-ink flex h-10 w-full min-w-0 items-center gap-2 rounded-full border-[1.5px] border-transparent px-4 md:w-[300px]",
        onCard ? "bg-card" : "bg-soft focus-within:bg-card",
      )}
    >
      <Search aria-hidden className="size-4 shrink-0" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={`Search ${w("account", { lower: true })} or ${w("contract", { lower: true })}`}
        aria-label="Search renewals"
        autoComplete="off"
        className="text-ink placeholder:text-mute min-w-0 flex-1 bg-transparent text-sm outline-none"
      />
    </label>
  );
}

export type Owner = { id: string; name: string };

/** The account owners on the page, by name. */
export function ownersOf(items: readonly Pick<RenewalItem, "owner">[]): Owner[] {
  const seen = new Map<string, Owner>();
  for (const r of items) seen.set(r.owner.id, r.owner);
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Everyone, Mine, or one account owner. */
export function OwnerMenu({
  owners,
  meId,
  value,
  onChange,
  onCard = false,
}: {
  owners: readonly Owner[];
  meId: string;
  /** "all", "me" or an owner's id. */
  value: string;
  onChange: (v: string) => void;
  onCard?: boolean;
}) {
  const w = useWord();
  const others = owners.filter((o) => o.id !== meId);
  const label =
    value === "all"
      ? "Everyone"
      : value === "me"
        ? "Mine"
        : firstName(owners.find((o) => o.id === value)?.name ?? "Everyone");
  return (
    <KitMenu>
      <KitMenuTrigger asChild>
        <button
          type="button"
          aria-label={`${w("account")} owner: ${label}`}
          className={cn(
            "inline-flex h-10 shrink-0 items-center gap-2 rounded-full px-3.5 text-sm font-semibold whitespace-nowrap transition-colors",
            value !== "all"
              ? "bg-ink text-shell"
              : onCard
                ? "bg-card hover:bg-line"
                : "bg-soft hover:bg-line",
          )}
        >
          <Users aria-hidden className="size-4" />
          {label}
          <ChevronDown aria-hidden className="size-4" />
        </button>
      </KitMenuTrigger>
      <KitMenuContent align="start">
        <KitMenuLabel>{w("account")} owner</KitMenuLabel>
        <KitMenuRadioGroup value={value} onValueChange={onChange}>
          <KitMenuRadioItem value="all">Everyone</KitMenuRadioItem>
          <KitMenuRadioItem value="me">Mine</KitMenuRadioItem>
          {others.length > 0 && <KitMenuSeparator />}
          {others.map((o) => (
            <KitMenuRadioItem key={o.id} value={o.id}>
              <EntityAvatar name={o.name} size={24} />
              {o.name}
            </KitMenuRadioItem>
          ))}
        </KitMenuRadioGroup>
      </KitMenuContent>
    </KitMenu>
  );
}

// ---------- what you can do to a renewal ----------

/** Drafts made or undone here before the page's data catches up, by contract id. */
export type LocalDrafts = Record<string, RenewalDraftView | null>;

/** A contract with a different renewal draft (or none), its stage following. */
export function withDraft(item: RenewalItem, draft: RenewalDraftView | null): RenewalItem {
  return { ...item, renewal: draft, stage: draft ? renewalStage(draft.status) : "none" };
}

export type RenewalActions = ReturnType<typeof useRenewalActions>;

/**
 * Start renewal (with Undo, or with a renewal deal), remind the signer whose turn it is, and
 * send a draft (on its own page, where it is checked and the signers are added). The page
 * shows a started draft at once; the refreshed data then takes over.
 */
export function useRenewalActions(setLocal: Dispatch<SetStateAction<LocalDrafts>>) {
  const router = useRouter();
  const w = useWord();
  const [busyId, setBusyId] = useState<string | null>(null);

  async function undoStart(item: RenewalItem, draftId: string) {
    const res = await deleteDraftAction(draftId);
    if (!res.ok) return void notify.error(res.error.message);
    setLocal((m) => ({ ...m, [item.id]: null }));
    router.refresh();
    notify.success("Change undone");
  }

  async function start(item: RenewalItem, withDeal: boolean): Promise<boolean> {
    if (busyId) return false;
    setBusyId(item.id);
    const res = await renewContractAction(item.id, { createDeal: withDeal });
    setBusyId(null);
    if (!res.ok) {
      notify.error(res.error.message);
      return false;
    }
    const { id, dealId, title } = res.data;
    const terms = renewalValues(
      {},
      { startDate: new Date(item.startDate), endDate: new Date(item.endDate) },
    );
    const draft: RenewalDraftView = {
      id,
      title,
      status: "DRAFT",
      startDate: `${terms.startDate}T00:00:00.000Z`,
      endDate: `${terms.endDate}T00:00:00.000Z`,
      createdAt: new Date().toISOString(),
      dealId,
      sentAt: null,
      signedAt: null,
      signers: [],
    };
    setLocal((m) => ({ ...m, [item.id]: draft }));
    router.refresh();
    const deal = w("deal", { lower: true });
    if (dealId) {
      // A deal can't be taken back from here, so this one has no Undo: it opens the deal.
      notify.success(`Renewal draft and ${deal} created for ${item.accountName}`, {
        action: { label: `Open the ${deal}`, onClick: () => router.push(`/pipeline?open=${dealId}`) },
      });
    } else {
      notify.success(`Renewal draft created for ${item.accountName}`, {
        action: { label: "Undo", onClick: () => void undoStart(item, id) },
      });
    }
    return true;
  }

  async function remind(item: RenewalItem) {
    const r = item.renewal;
    const signer = r ? signerToRemind(r.signers) : null;
    if (!r || !signer || busyId) return;
    setBusyId(item.id);
    const res = await resendLinkAction(r.id, signer.id);
    setBusyId(null);
    if (!res.ok) return void notify.error(res.error.message);
    notify.success(`Reminder sent to ${signer.name}`);
    router.refresh();
  }

  function send(item: RenewalItem) {
    if (item.renewal) router.push(`/contracts/${item.renewal.id}?send=1`);
  }

  return { busyId, start, remind, send };
}
