"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Hourglass,
  Layers,
  Megaphone,
  Send,
  Undo2,
  type LucideIcon,
} from "lucide-react";

import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { replyRate, type MetaState } from "@/modules/templates/service";
import { CHANNEL_LABEL, type LibraryTemplate } from "@/modules/templates/types";

/** "First hello (WhatsApp)": a template's name where channels share a list. */
export const nameWithChannel = (t: Pick<LibraryTemplate, "name" | "channel">) =>
  `${t.name} (${CHANNEL_LABEL[t.channel]})`;

const META: Record<MetaState, { label: string; short: string; icon: LucideIcon; tone?: string }> = {
  APPROVED: { label: "Meta approved", short: "Approved", icon: CheckCircle2 },
  PENDING: { label: "Meta reviewing", short: "Reviewing", icon: Hourglass },
  REJECTED: {
    label: "Rejected by Meta",
    short: "Rejected",
    icon: AlertTriangle,
    tone: "border-danger/40 text-danger",
  },
  NOT_SUBMITTED: {
    label: "Not sent to Meta",
    short: "Not sent",
    icon: Send,
    tone: "border-mute border-dashed bg-transparent",
  },
};

const pill =
  "inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-xs font-semibold whitespace-nowrap";

/** Meta's verdict on a WhatsApp template. */
export function MetaPill({ status, className }: { status: MetaState; className?: string }) {
  const m = META[status];
  const Icon = m.icon;
  return (
    <span title={m.label} className={cn(pill, "bg-soft border-line", m.tone, className)}>
      <Icon aria-hidden className="size-3.5" />
      {m.label}
    </span>
  );
}

/** A small neutral pill (a language, a stage). */
export function SoftPill({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <span className={cn(pill, "bg-soft border-line font-medium", className)}>{children}</span>;
}

/**
 * Whether reps can use it: waiting for approval, sent back, or the on/off switch. The switch
 * is a control for those who write templates and a plain word for everyone else.
 */
export function StatusControl({
  t,
  canManage,
  onToggle,
  className,
}: {
  t: LibraryTemplate;
  canManage: boolean;
  onToggle: () => void;
  className?: string;
}) {
  if (t.approval === "PENDING" || t.approval === "DRAFT")
    return (
      <span
        title="Reps do not see it until it is approved"
        className={cn(pill, "bg-soft border-line", className)}
      >
        <Hourglass aria-hidden className="size-3.5" />
        Awaiting approval
      </span>
    );
  if (t.approval === "REJECTED")
    return (
      <span
        title={`Sent back${t.writer ? ` to ${t.writer.name}` : ""}`}
        className={cn(pill, "bg-soft border-line", className)}
      >
        <Undo2 aria-hidden className="size-3.5" />
        Sent back
      </span>
    );
  const knob = (
    <span
      aria-hidden
      className={cn(
        "relative h-5 w-[34px] shrink-0 rounded-full transition-colors",
        t.active ? "bg-ink" : "bg-line",
      )}
    >
      <span
        className={cn(
          "bg-card absolute top-[3px] left-[3px] size-3.5 rounded-full transition-transform",
          t.active && "translate-x-[14px]",
        )}
      />
    </span>
  );
  if (!canManage)
    return (
      <span
        className={cn(
          "inline-flex h-8 items-center gap-2 pr-2.5 pl-1 text-xs font-semibold",
          className,
        )}
      >
        {knob}
        {t.active ? "On" : "Off"}
      </span>
    );
  return (
    <button
      type="button"
      role="switch"
      aria-checked={t.active}
      aria-label={`Offer ${nameWithChannel(t)} to reps`}
      title={t.active ? "On: reps can use it" : "Off: reps do not see it"}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className={cn(
        "hover:bg-card inline-flex h-8 items-center gap-2 rounded-full pr-2.5 pl-1 text-xs font-semibold whitespace-nowrap transition-colors",
        className,
      )}
    >
      {knob}
      {t.active ? "On" : "Off"}
    </button>
  );
}

/** Replies to campaign sends: "31% of 214 sent", or "None yet". */
export function ReplyRate({ t, inline = false }: { t: LibraryTemplate; inline?: boolean }) {
  const rate = replyRate(t.stats);
  if (rate === null)
    return (
      <span title="Not sent in a campaign yet" className="text-mute text-xs">
        None yet
      </span>
    );
  return (
    <span
      title={`${t.stats.replied} of ${t.stats.sent} campaign sends got a reply`}
      className={cn("flex text-xs leading-tight", inline ? "items-baseline gap-1.5" : "flex-col")}
    >
      <b className="text-sm font-bold tabular-nums">{rate}%</b>
      <span className="text-mute tabular-nums">of {t.stats.sent.toLocaleString("en-GB")} sent</span>
    </span>
  );
}

/** The sequences and campaigns that send it. */
export function UsedIn({ t }: { t: LibraryTemplate }) {
  const fmt = useFormat();
  const month = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", {
      month: "short",
      year: "numeric",
      timeZone: fmt.timeZone,
    }).format(new Date(iso));
  return (
    <div className="border-line mt-3 border-t pt-3 text-xs">
      <h4 className="mb-2 text-xs font-semibold">Used in</h4>
      {t.used.length === 0 ? (
        <p className="text-mute">No sequence or campaign uses it yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {t.used.map((u) => (
            <li key={`${u.kind}:${u.id}`} className="flex items-start gap-2">
              {u.kind === "SEQUENCE" ? (
                <Layers aria-hidden className="mt-px size-3.5 shrink-0" />
              ) : (
                <Megaphone aria-hidden className="mt-px size-3.5 shrink-0" />
              )}
              <span>
                <b className="font-semibold">{u.name}</b>{" "}
                {u.kind === "SEQUENCE" ? `sequence, step ${u.step}` : `campaign, ${month(u.at)}`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** "the New lead welcome sequence (step 1) and the Renewals campaign (Nov 2026)". */
export function usedInWords(t: LibraryTemplate, timeZone: string): string {
  const month = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone }).format(
      new Date(iso),
    );
  const parts = t.used.map((u) =>
    u.kind === "SEQUENCE"
      ? `the ${u.name} sequence (step ${u.step})`
      : `the ${u.name} campaign (${month(u.at)})`,
  );
  if (parts.length < 2) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
