"use client";

import { createContext, useContext } from "react";
import { CampaignStatus } from "@prisma/client";
import {
  CircleCheck,
  Clock,
  Hourglass,
  Mail,
  MessageCircle,
  MessageSquare,
  Pencil,
  Send,
  X,
  type LucideIcon,
} from "lucide-react";

import { useWord } from "@/components/industry/industry-provider";
import { Pill } from "@/components/shared/pills";
import { cn } from "@/lib/utils";
import {
  playTitleIn,
  whenText,
  type CampaignChannel,
  type CommsSettings,
} from "@/modules/campaigns/service";
import type { CampaignRow } from "@/modules/campaigns/types";

/** What every part of the page needs: the clock, the organisation's rules and zone, and who is looking. */
export type CampaignsCtx = {
  now: Date;
  rules: CommsSettings;
  userId: string;
  manager: boolean;
};

const Ctx = createContext<CampaignsCtx | null>(null);
export const CampaignsProvider = Ctx.Provider;

export function useCampaigns(): CampaignsCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useCampaigns outside the Campaigns page");
  return c;
}

export const int = (n: number) => n.toLocaleString("en-GB");
export const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const an = (w: string) => (/^[aeiou]/i.test(w) ? "an" : "a");
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

export const CHANNEL_LABEL: Record<CampaignChannel, string> = {
  sms: "SMS",
  email: "Email",
  whatsapp: "WhatsApp",
};
export const CHANNEL_ICON: Record<CampaignChannel, LucideIcon> = {
  sms: MessageSquare,
  email: Mail,
  whatsapp: MessageCircle,
};

export const STATUS: Record<
  CampaignStatus,
  { label: string; icon: LucideIcon; strong?: boolean; mute?: boolean }
> = {
  DRAFT: { label: "Draft", icon: Pencil },
  PENDING_APPROVAL: { label: "Waiting for approval", icon: Hourglass, strong: true },
  SCHEDULED: { label: "Scheduled", icon: Clock },
  SENDING: { label: "Sending", icon: Send },
  SENT: { label: "Sent", icon: CircleCheck },
  CANCELLED: { label: "Stopped", icon: X, mute: true },
};

export function StatusPill({ status }: { status: CampaignStatus }) {
  const s = STATUS[status];
  return (
    <Pill
      strong={s.strong}
      className={cn("inline-flex items-center gap-1.5", s.mute && "text-mute")}
    >
      <s.icon aria-hidden className="size-3.5" />
      {s.label}
    </Pill>
  );
}

/** A small label on a row: "A/B", failures, silent leads. */
export function Tag({
  danger,
  title,
  children,
}: {
  danger?: boolean;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      title={title}
      className={cn(
        "bg-card inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-[7px] text-[11.5px] font-semibold whitespace-nowrap",
        danger && "text-danger ring-1 ring-current ring-inset",
      )}
    >
      {children}
    </span>
  );
}

export function ChannelIcon({
  channel,
  large,
  className,
}: {
  channel: CampaignChannel;
  large?: boolean;
  className?: string;
}) {
  const Icon = CHANNEL_ICON[channel];
  return (
    <span
      role="img"
      aria-label={CHANNEL_LABEL[channel]}
      title={CHANNEL_LABEL[channel]}
      className={cn(
        "grid shrink-0 place-items-center rounded-full",
        large ? "size-12" : "size-10",
        className ?? "bg-soft",
      )}
    >
      <Icon aria-hidden className={large ? "size-5" : "size-[18px]"} />
    </span>
  );
}

/** The organisation's words for the people a campaign goes to and what comes out of it. */
export function useCampaignWords() {
  const w = useWord();
  const leads = w("lead", { plural: true, lower: true });
  const deal = w("deal", { lower: true });
  return {
    /** "contacts", "lead", "visitors"... for `n` people of the audience. */
    aud: (audience: CampaignRow["audience"], n: number) =>
      w(audience === "leads" ? "lead" : "contact", { plural: n !== 1, lower: true }),
    leads,
    Leads: w("lead", { plural: true }),
    lead: w("lead", { lower: true }),
    account: w("account", { lower: true }),
    Account: w("account"),
    /** What a campaign turns into: new leads from replies, or (a lead campaign) conversions. */
    out: (audience: CampaignRow["audience"]) =>
      audience === "leads" ? "Converted" : `New ${leads}`,
    outTitle: (audience: CampaignRow["audience"]) =>
      audience === "leads"
        ? `Became ${an(deal)} ${deal} since the send`
        : `${w("lead", { plural: true })} created from replies to this campaign`,
    play: (key: string) => playTitleIn(key, (noun, many) => w(noun, { plural: many, lower: true })),
  };
}
export type CampaignWords = ReturnType<typeof useCampaignWords>;

/** What the campaign's own count of new leads or conversions is. */
export const outOf = (c: CampaignRow) =>
  c.audience === "leads" ? c.counts.converted : c.counts.newLeads;

/** "Email to 412 contacts". */
export function audLine(c: CampaignRow, words: CampaignWords) {
  return `${CHANNEL_LABEL[c.channel]} to ${int(c.counts.total)} ${words.aud(c.audience, c.counts.total)}`;
}

/** "sent today 08:05", "goes Thu 17 Dec, 10:00 once approved", "stopped yesterday 14:39". */
export function timeText(c: CampaignRow, now: Date, tz: string): string {
  const at = (d: Date) => whenText(d, now, tz, { lower: true });
  const ahead = +c.at > +now;
  switch (c.status) {
    case CampaignStatus.SENT:
      return `sent ${at(c.at)}`;
    case CampaignStatus.SENDING:
      return `started ${at(c.at)}`;
    case CampaignStatus.PENDING_APPROVAL:
      return ahead ? `goes ${at(c.at)} once approved` : "goes as soon as it is approved";
    case CampaignStatus.SCHEDULED:
      return ahead ? `goes ${at(c.at)}` : "goes in a few minutes";
    case CampaignStatus.DRAFT:
      return `drafted ${at(c.createdAt)}`;
    default:
      return `stopped ${at(c.stoppedAt ?? c.at)}`;
  }
}

/** Who did something, from the viewer's side: "you" or their name. */
export function who(name: string | null, id: string | null, userId: string): string {
  if (id && id === userId) return "you";
  return name || "the app";
}

/** Sent, delivered, replied and new leads in a row of four, for a sent campaign. */
export function MiniFunnel({ c }: { c: CampaignRow }) {
  const words = useCampaignWords();
  const k = c.counts;
  const tot = k.total || 1;
  const cells: { label: string; n: number; hi?: boolean; title?: string }[] = [
    { label: "Sent", n: k.reached },
    { label: "Delivered", n: k.delivered },
    { label: "Replied", n: k.replied, hi: true },
    { label: words.out(c.audience), n: outOf(c), hi: true, title: words.outTitle(c.audience) },
  ];
  return (
    <ul aria-label={`Results of ${c.name}`} className="grid grid-cols-4 gap-2.5">
      {cells.map((x) => (
        <li key={x.label} title={x.title} className="flex min-w-0 flex-col">
          <span
            className={cn(
              "text-[15px] leading-tight tabular-nums",
              x.hi ? "font-bold" : "font-semibold",
            )}
          >
            {int(x.n)}
          </span>
          <span className="text-mute truncate text-xs">{x.label}</span>
          <span aria-hidden className="bg-card mt-1.5 h-1 overflow-hidden rounded-full">
            <i
              className={cn("block h-full rounded-full", x.hi ? "bg-ink" : "bg-chart-2")}
              style={{ width: `${x.n ? Math.max(3, Math.round((x.n / tot) * 100)) : 0}%` }}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** A thin progress bar (sending). */
export function Bar({ value, className }: { value: number; className?: string }) {
  return (
    <span aria-hidden className={cn("block h-1.5 overflow-hidden rounded-full", className)}>
      <i
        className="bg-ink block h-full rounded-full"
        style={{ width: `${Math.max(0, Math.min(100, Math.round(value * 100)))}%` }}
      />
    </span>
  );
}

/** Pill tabs with counts (status on the list, the detail's sections), arrows move between them. */
export function PillTabs<K extends string>({
  label,
  tabs,
  value,
  onChange,
  className,
}: {
  label: string;
  tabs: readonly { key: K; label: string; count?: number | string | null }[];
  value: K;
  onChange: (key: K) => void;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        "-mx-1 flex [scrollbar-width:none] gap-1.5 overflow-x-auto px-1 pb-0.5",
        className,
      )}
    >
      {tabs.map((t, i) => {
        const on = t.key === value;
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(t.key)}
            onKeyDown={(e) => {
              const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
              if (!step) return;
              e.preventDefault();
              const next = tabs[(i + step + tabs.length) % tabs.length]!;
              onChange(next.key);
              const list = e.currentTarget.parentElement;
              requestAnimationFrame(() =>
                list?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus(),
              );
            }}
            className={cn(
              "flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold whitespace-nowrap transition-colors",
              on ? "bg-ink text-shell" : "bg-soft hover:bg-line",
            )}
          >
            {t.label}
            {t.count != null && (
              <span className={cn("text-xs tabular-nums", on ? "opacity-70" : "text-mute")}>
                {typeof t.count === "number" ? int(t.count) : t.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
