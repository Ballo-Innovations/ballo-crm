"use client";

import { useState } from "react";
import { CampaignStatus } from "@prisma/client";
import {
  Check,
  ChevronDown,
  CircleAlert,
  Clock,
  Ellipsis,
  Eye,
  Hourglass,
  Layers,
  Pencil,
  Repeat,
  Search,
  Send,
  Trophy,
  Users,
  X,
} from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { NoResults } from "@/components/shared/page-states";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import {
  abVerdict,
  CAMPAIGN_GROUPS,
  campaignMatches,
  groupOf,
  ratePct,
  sortForGroup,
  whenText,
  type CampaignChannel,
  type CampaignFilters,
  type CampaignGroup,
} from "@/modules/campaigns/service";
import type { CampaignRow } from "@/modules/campaigns/types";

import { useCampaignActions } from "./campaign-actions";
import type { DetailTab } from "./campaign-detail";
import {
  audLine,
  Bar,
  CHANNEL_ICON,
  CHANNEL_LABEL,
  ChannelIcon,
  firstName,
  int,
  MiniFunnel,
  PillTabs,
  plural,
  STATUS,
  Tag,
  timeText,
  useCampaignWords,
  useCampaigns,
  who,
} from "./campaign-bits";

type StatusTab = "ALL" | CampaignGroup;

/** Does a campaign pass the search, channel and Mine filters (title of its play included)? */
export function useMatches(filters: CampaignFilters) {
  const { userId } = useCampaigns();
  const words = useCampaignWords();
  return (c: CampaignRow) =>
    campaignMatches({ ...c, play: c.playKey ? words.play(c.playKey) : null }, filters, userId);
}

export const filtered = (f: CampaignFilters) => !!f.q.trim() || f.channel !== "all" || f.mine;

/** Search, channel and Everyone | Mine (managers; a rep only has their own). */
export function Toolbar({
  filters,
  onChange,
  count,
  compact,
}: {
  filters: CampaignFilters;
  onChange: (f: CampaignFilters) => void;
  count?: number;
  compact?: boolean;
}) {
  const { manager } = useCampaigns();
  const ChannelGlyph = filters.channel === "all" ? Layers : CHANNEL_ICON[filters.channel];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label
        className={cn(
          "bg-soft focus-within:border-ink focus-within:bg-card flex h-11 min-w-0 flex-[1_1_220px] items-center gap-2 rounded-full border-[1.5px] border-transparent px-4",
          compact ? "sm:max-w-[220px]" : "sm:max-w-[320px]",
        )}
      >
        <Search className="text-mute size-4 shrink-0" aria-hidden />
        <span className="sr-only">Search campaigns</span>
        <input
          type="search"
          value={filters.q}
          onChange={(e) => onChange({ ...filters, q: e.target.value })}
          placeholder="Search campaigns"
          autoComplete="off"
          className="placeholder:text-mute min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
      </label>
      <DropdownMenu>
        <DropdownMenuTrigger
          className={cn(
            "inline-flex h-11 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors",
            filters.channel === "all" ? "bg-soft hover:bg-line" : "bg-ink text-shell",
          )}
        >
          <ChannelGlyph aria-hidden className="size-4" />
          {filters.channel === "all" ? "All channels" : CHANNEL_LABEL[filters.channel]}
          <ChevronDown aria-hidden className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="bg-card text-ink w-52 rounded-[18px] border-0 p-2 shadow-[0_18px_48px_rgb(0_0_0/0.16)]"
        >
          {(["all", "sms", "email", "whatsapp"] as const).map((k) => {
            const Icon = k === "all" ? Layers : CHANNEL_ICON[k];
            return (
              <DropdownMenuItem
                key={k}
                onSelect={() => onChange({ ...filters, channel: k as CampaignChannel | "all" })}
                className="focus:bg-soft flex items-center gap-2.5 rounded-2xl px-3 py-2.5 text-sm font-medium"
              >
                <Icon aria-hidden className="size-4" />
                <span className="flex-1">{k === "all" ? "All channels" : CHANNEL_LABEL[k]}</span>
                {filters.channel === k && <Check aria-label="Selected" className="size-4" />}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      {manager && (
        <div role="group" aria-label="Sent by" className="bg-soft flex shrink-0 rounded-full p-1">
          {[
            { mine: false, label: "Everyone" },
            { mine: true, label: "Mine" },
          ].map((o) => (
            <button
              key={o.label}
              type="button"
              aria-pressed={filters.mine === o.mine}
              onClick={() => onChange({ ...filters, mine: o.mine })}
              className={cn(
                "h-9 rounded-full px-3.5 text-sm font-semibold transition-colors",
                filters.mine === o.mine ? "bg-ink text-shell" : "text-mute hover:text-ink",
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
      {count !== undefined && (
        <span className="text-mute ml-auto hidden text-[13px] tabular-nums sm:inline">
          {int(count)} {plural(count, "campaign", "campaigns")}
        </span>
      )}
    </div>
  );
}

/** Nothing matches the search or the filters. */
export function NoMatch({
  filters,
  onReset,
  where,
}: {
  filters: CampaignFilters;
  onReset: () => void;
  where?: string;
}) {
  const q = filters.q.trim();
  if (q)
    return (
      <NoResults
        title={`No campaigns match "${q}"${where ? ` in ${where}` : ""}`}
        text="Search by the campaign's name, its play or who sent it."
        onClear={onReset}
      />
    );
  return (
    <div className="flex flex-col items-center px-4 py-[30px] text-center">
      <h2 className="mb-1.5 text-lg font-semibold">Nothing here</h2>
      <p className="text-mute mb-4 max-w-[360px] text-sm leading-normal">
        No campaigns match these filters{where ? ` in ${where}` : ""}.
      </p>
      <AppButton variant="secondary" onClick={onReset}>
        Show all campaigns
      </AppButton>
    </div>
  );
}

/**
 * Option A, "By status, with a funnel": status tabs, then the campaigns in groups (waiting for
 * approval, drafts, going out, sent, stopped), each row with its mini funnel, its progress or
 * when it goes, and the one figure that matters.
 */
export function CampaignList({
  rows,
  filters,
  onFilters,
  onOpen,
}: {
  rows: CampaignRow[];
  filters: CampaignFilters;
  onFilters: (f: CampaignFilters) => void;
  onOpen: (id: string, tab?: DetailTab) => void;
}) {
  const matches = useMatches(filters);
  const [tab, setTab] = useState<StatusTab>("ALL");
  const [showStopped, setShowStopped] = useState(false);
  const base = rows.filter(matches);
  const count = (g: StatusTab) =>
    g === "ALL" ? base.length : base.filter((c) => groupOf(c.status) === g).length;
  const tabs = [
    { key: "ALL" as const, label: "All", count: count("ALL") },
    ...CAMPAIGN_GROUPS.filter(
      (g) => g.key !== "DRAFT" || rows.some((c) => groupOf(c.status) === "DRAFT"),
    ).map((g) => ({ key: g.key, label: g.tab, count: count(g.key) })),
  ];
  const list = tab === "ALL" ? base : base.filter((c) => groupOf(c.status) === tab);
  const reset = () => {
    onFilters({ q: "", channel: "all", mine: false });
    setTab("ALL");
  };

  return (
    <section
      aria-label="Campaigns"
      className="bg-card rounded-card @container flex flex-col gap-3.5 p-4 md:p-[26px]"
    >
      <PillTabs label="Status" tabs={tabs} value={tab} onChange={setTab} />
      <Toolbar filters={filters} onChange={onFilters} count={list.length} />
      {list.length === 0 ? (
        <NoMatch filters={filters} onReset={reset} />
      ) : (
        <div className="flex flex-col gap-[22px]">
          {CAMPAIGN_GROUPS.map((g) => {
            const items = sortForGroup(
              list.filter((c) => groupOf(c.status) === g.key),
              g.key,
            );
            if (!items.length) return null;
            const folded = g.key === "STOPPED" && tab === "ALL" && !showStopped;
            return (
              <section key={g.key} aria-label={g.label}>
                <header className="mx-1 mb-2.5 flex flex-wrap items-center gap-2">
                  <h3 className="text-[15px] font-semibold">{g.label}</h3>
                  <span className="bg-soft text-mute rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums">
                    {int(items.length)}
                  </span>
                  <GroupSummary group={g.key} items={items} />
                </header>
                {folded ? (
                  <button
                    type="button"
                    onClick={() => setShowStopped(true)}
                    className="border-bar2 text-mute hover:border-ink hover:text-ink flex h-12 w-full items-center justify-center gap-1.5 rounded-2xl border-[1.5px] border-dashed text-[13.5px] font-semibold transition-colors"
                  >
                    <ChevronDown aria-hidden className="size-4" />
                    Show {int(items.length)} stopped {plural(items.length, "campaign", "campaigns")}
                  </button>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {items.map((c) => (
                      <Row key={c.id} c={c} onOpen={onOpen} />
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}

function GroupSummary({ group, items }: { group: CampaignGroup; items: CampaignRow[] }) {
  const cls = "text-mute w-full text-[13px] sm:ml-auto sm:w-auto";
  if (group === "WAIT")
    return <span className={cls}>A manager or admin other than the sender approves</span>;
  if (group === "GOING") {
    const q = items.reduce((n, c) => n + c.counts.queued, 0);
    return (
      <span className={cls}>
        {int(q)} {plural(q, "message", "messages")} still to go
      </span>
    );
  }
  if (group === "SENT") {
    const r = items.reduce((n, c) => n + c.counts.reached, 0);
    const rep = items.reduce((n, c) => n + c.counts.replied, 0);
    return (
      <span className={cls}>
        {int(r)} {plural(r, "message", "messages")}, {ratePct(rep, r)} replied
      </span>
    );
  }
  return null;
}

function Row({ c, onOpen }: { c: CampaignRow; onOpen: (id: string, tab?: DetailTab) => void }) {
  const { now, rules, userId } = useCampaigns();
  const words = useCampaignWords();
  const k = c.counts;
  const tz = rules.timeZone;
  const at = (d: Date) => whenText(d, now, tz, { lower: true });
  const stopped = c.status === CampaignStatus.CANCELLED;

  let mid: React.ReactNode = null;
  let key: React.ReactNode = null;
  switch (c.status) {
    case CampaignStatus.SENT:
      mid = <MiniFunnel c={c} />;
      key = (
        <>
          <b className="block text-xl leading-tight font-bold tabular-nums">
            {ratePct(k.replied, k.reached)}
          </b>
          <small className="text-mute block text-xs whitespace-nowrap">reply rate</small>
        </>
      );
      break;
    case CampaignStatus.SENDING: {
      const gone = k.reached + k.failed;
      const all = gone + k.queued;
      const n = c.next;
      mid = (
        <div className="min-w-0">
          <div className="text-[13.5px]">
            <b className="font-semibold tabular-nums">
              {int(gone)} of {int(all)}
            </b>{" "}
            gone
          </div>
          <Bar value={all ? gone / all : 1} className="bg-card mt-1.5 mb-1" />
          <small className="text-mute block truncate text-xs">
            {k.queued === 0
              ? "All gone"
              : n?.why === "limit"
                ? `${int(k.queued)} left, from ${at(n.at)} (daily limit)`
                : n?.why === "quiet"
                  ? `${int(k.queued)} left, from ${at(n.at)} (quiet hours)`
                  : `${int(k.queued)} left, going out now`}
          </small>
        </div>
      );
      key = (
        <>
          <b className="block text-xl leading-tight font-bold tabular-nums">{int(k.replied)}</b>
          <small className="text-mute block text-xs whitespace-nowrap">
            {plural(k.replied, "reply", "replies")} so far
          </small>
        </>
      );
      break;
    }
    case CampaignStatus.SCHEDULED:
      mid = (
        <Info icon={Clock} title={+c.at > +now ? `Goes ${at(c.at)}` : "Goes in a few minutes"}>
          {c.sendTime === "BEST_TIME"
            ? "Best time"
            : c.sendTime === "SCHEDULED"
              ? "Set time"
              : "As soon as possible"}{" "}
          · {int(k.queued)} {words.aud(c.audience, k.queued)}
          {k.held ? `, ${int(k.held)} held back` : ""}
        </Info>
      );
      key = (
        <>
          <b className="block text-xl leading-tight font-bold tabular-nums">{int(k.queued)}</b>
          <small className="text-mute block text-xs whitespace-nowrap">to get it</small>
        </>
      );
      break;
    case CampaignStatus.PENDING_APPROVAL:
      mid = (
        <Info icon={Users} title={`${int(k.queued)} ${words.aud(c.audience, k.queued)} can get it`}>
          {k.queued > rules.approvalOver
            ? `Over ${int(rules.approvalOver)}, so a second person approves`
            : "A second person approves"}{" "}
          · {+c.at > +now ? `goes ${at(c.at)}` : "goes once approved"}
        </Info>
      );
      key = c.can.approve ? (
        <AppButton size="sm" className="relative z-10" onClick={() => onOpen(c.id, "message")}>
          Review
        </AppButton>
      ) : (
        <small className="text-mute block text-xs whitespace-nowrap">With a manager</small>
      );
      break;
    case CampaignStatus.DRAFT:
      mid = (
        <Info icon={Pencil} title="Not booked to go">
          {int(k.total)} {words.aud(c.audience, k.total)}
        </Info>
      );
      break;
    default:
      mid = (
        <Info
          mute
          title={`Stopped ${at(c.stoppedAt ?? c.at)} by ${who(c.stoppedBy, c.stoppedById, userId)}`}
        >
          {k.reached ? `${int(k.reached)} went before it stopped · ` : "Nobody got it · "}
          {int(k.stopped)} did not go
        </Info>
      );
  }

  const by = c.createdById === userId ? "You" : firstName(c.createdBy) || "A former member";
  return (
    <li
      className={cn(
        "relative grid min-h-[76px] grid-cols-[40px_minmax(0,1fr)_auto_34px] items-center gap-x-2.5 gap-y-3 rounded-2xl p-3 transition-colors @min-[600px]:gap-x-3.5 @min-[600px]:px-3.5",
        "@min-[860px]:grid-cols-[40px_minmax(0,1fr)_300px_92px_34px] @min-[1040px]:grid-cols-[40px_minmax(0,1fr)_360px_100px_34px]",
        stopped ? "ring-line hover:bg-soft ring-[1.5px] ring-inset" : "bg-soft hover:bg-line",
      )}
    >
      <ChannelIcon
        channel={c.channel}
        className={cn("col-start-1 row-start-1", stopped ? "bg-soft" : "bg-card")}
      />
      <div className="col-start-2 row-start-1 min-w-0">
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 @min-[600px]:flex-nowrap">
          <button
            type="button"
            onClick={() => onOpen(c.id)}
            aria-label={`${c.name}, ${STATUS[c.status].label}`}
            className="focus-visible:after:ring-ink line-clamp-2 min-w-0 text-left text-[14.5px] font-semibold outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-2 @min-[600px]:line-clamp-1"
          >
            {c.name}
          </button>
          {c.variants && <Tag title="A/B test">A/B</Tag>}
          {k.failed > 0 && c.status !== CampaignStatus.PENDING_APPROVAL && (
            <Tag danger title={`${int(k.failed)} failed`}>
              <CircleAlert aria-hidden className="size-[11px]" />
              {int(k.failed)}
            </Tag>
          )}
          {c.silent > 0 && c.status === CampaignStatus.SENT && (
            <Tag title={`Open ${words.leads} with no reply after a week`}>
              {int(c.silent)} silent
            </Tag>
          )}
        </div>
        <small className="text-mute mt-0.5 block text-[12.5px] leading-snug @min-[600px]:truncate">
          {audLine(c, words)} · {by} · {timeText(c, now, tz)}
        </small>
      </div>
      <div className="col-span-full row-start-2 min-w-0 @min-[860px]:col-span-1 @min-[860px]:col-start-3 @min-[860px]:row-start-1">
        {mid}
      </div>
      <div className="col-start-3 row-start-1 justify-self-end text-right @min-[860px]:col-start-4">
        {key}
      </div>
      <div className="relative z-10 col-start-4 row-start-1 @min-[860px]:col-start-5">
        <RowMenu c={c} onOpen={onOpen} />
      </div>
    </li>
  );
}

function Info({
  icon: Icon,
  title,
  mute,
  children,
}: {
  icon?: typeof Clock;
  title: string;
  mute?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <b
        className={cn(
          "flex items-center gap-1.5 text-[13.5px]",
          mute ? "text-mute font-medium" : "font-semibold",
        )}
      >
        {Icon && <Icon aria-hidden className="size-[15px] shrink-0" />}
        <span className="truncate">{title}</span>
      </b>
      <small className="text-mute block truncate text-xs">{children}</small>
    </div>
  );
}

function RowMenu({ c, onOpen }: { c: CampaignRow; onOpen: (id: string, tab?: DetailTab) => void }) {
  const act = useCampaignActions();
  const k = c.counts;
  const [a, b] = c.variants ?? [];
  const v = a && b ? abVerdict(a, b) : null;
  const lead = v && "lead" in v ? v.lead : null;
  const item =
    "focus:bg-soft flex items-center gap-2.5 rounded-2xl px-3 py-2.5 text-sm font-medium";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Actions for ${c.name}`}
        className="bg-card hover:bg-shell grid size-[34px] place-items-center rounded-full transition-colors"
      >
        <Ellipsis aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="bg-card text-ink w-64 rounded-[18px] border-0 p-2 shadow-[0_18px_48px_rgb(0_0_0/0.16)]"
      >
        <div className="text-mute truncate px-3 pt-1 pb-2 text-xs font-semibold">{c.name}</div>
        <DropdownMenuItem className={item} onSelect={() => onOpen(c.id)}>
          <Eye aria-hidden className="size-4" />
          Open
        </DropdownMenuItem>
        {c.can.approve && (
          <DropdownMenuItem className={item} onSelect={() => act.approve(c)}>
            <Check aria-hidden className="size-4" />
            Approve
          </DropdownMenuItem>
        )}
        {c.can.test && (
          <DropdownMenuItem className={item} onSelect={() => act.test(c)}>
            <Send aria-hidden className="size-4" />
            Send me a test
          </DropdownMenuItem>
        )}
        {k.reached > 0 && (
          <DropdownMenuItem className={item} onSelect={() => onOpen(c.id, "people")}>
            <Users aria-hidden className="size-4" />
            See who replied
          </DropdownMenuItem>
        )}
        {c.can.pickWinner && lead && (
          <DropdownMenuItem className={item} onSelect={() => act.pickWinner(c, lead)}>
            <Trophy aria-hidden className="size-4" />
            Pick version {lead} as the winner
          </DropdownMenuItem>
        )}
        {c.can.followUp && (
          <DropdownMenuItem className={item} onSelect={() => act.followUp(c)}>
            <Repeat aria-hidden className="size-4" />
            Follow up the {int(k.noReply)} who did not reply
          </DropdownMenuItem>
        )}
        {c.status === CampaignStatus.PENDING_APPROVAL && !c.can.approve && (
          <div className="text-mute flex items-center gap-2.5 px-3 py-2 text-[13px]">
            <Hourglass aria-hidden className="size-4" />
            Waiting for a manager or admin
          </div>
        )}
        {c.can.stop && (
          <>
            <div className="bg-line mx-2 my-1 h-px" />
            <DropdownMenuItem
              className={cn(item, "text-danger focus:text-danger")}
              onSelect={() => act.askStop(c)}
            >
              <X aria-hidden className="size-4" />
              {c.status === CampaignStatus.SENDING ? "Stop sending" : "Stop campaign"}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
