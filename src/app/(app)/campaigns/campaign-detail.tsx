"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CampaignStatus } from "@prisma/client";
import {
  ChartColumn,
  Check,
  CircleAlert,
  CircleCheck,
  Clock,
  FileText,
  Hourglass,
  Info,
  Layers,
  Pencil,
  Repeat,
  Send,
  Snail,
  TrendingUp,
  Trophy,
  Undo2,
  Users,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { DockedDrawer } from "@/components/shared/docked-drawer";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { useFormat } from "@/components/shared/organisation-locale";
import { ErrorState, GhostRows } from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import { cn } from "@/lib/utils";
import { campaignPeopleAction } from "@/modules/campaigns/actions";
import {
  abVerdict,
  abVerdictText,
  ratePct,
  SEND_BUCKETS,
  STOPPED_REASON,
  UNDO_STOP_MINUTES,
  whenFull,
  whenIn,
  whenText,
  type SendBucket,
} from "@/modules/campaigns/service";
import type { CampaignPerson, CampaignRow } from "@/modules/campaigns/types";
import { MERGE_FIELDS, smsSize } from "@/modules/templates/service";

import { useCampaignActions } from "./campaign-actions";
import {
  audLine,
  Bar,
  ChannelIcon,
  firstName,
  int,
  outOf,
  PillTabs,
  plural,
  StatusPill,
  Tag,
  timeText,
  useCampaignWords,
  useCampaigns,
  who,
} from "./campaign-bits";

export type DetailTab = "results" | "people" | "message";
const TAB_LABEL: Record<DetailTab, string> = {
  results: "Results",
  people: "People",
  message: "Message",
};

/** "Email to 412 contacts · you · sent today 08:05". */
function useSubtitle(): (c: CampaignRow) => string {
  const { now, rules, userId } = useCampaigns();
  const words = useCampaignWords();
  return (c) =>
    `${audLine(c, words)} · ${who(c.createdBy, c.createdById, userId)} · ${timeText(c, now, rules.timeZone)}`;
}

/** A campaign in the detail modal (the list, and the calendar below 1100px). */
export function CampaignModal({
  c,
  open,
  tab,
  onTab,
  onClose,
}: {
  c: CampaignRow | null;
  open: boolean;
  tab: DetailTab;
  onTab: (t: DetailTab) => void;
  onClose: () => void;
}) {
  const subtitle = useSubtitle();
  // Keep the last campaign on screen while the modal fades out.
  const [shown, setShown] = useState<CampaignRow | null>(c);
  useEffect(() => {
    if (c) setShown(c);
  }, [c]);
  const row = c ?? shown;
  if (!row)
    return (
      <DockedDrawer open={false} onClose={onClose} title="Campaign">
        {null}
      </DockedDrawer>
    );
  return (
    <DockedDrawer
      open={open && !!c}
      onClose={onClose}
      title={row.name}
      subtitle={subtitle(row)}
      avatar={<ChannelIcon channel={row.channel} large />}
      tabs={
        <div className="flex flex-col gap-3">
          <Tags c={row} />
          <Tabs c={row} tab={tab} onTab={onTab} />
        </div>
      }
      footer={<Footer c={row} onClose={onClose} />}
    >
      <Banner c={row} />
      <Body c={row} tab={tab} onTab={onTab} />
    </DockedDrawer>
  );
}

/** The same campaign docked beside the calendar on wide screens. */
export function CampaignPanel({
  c,
  tab,
  onTab,
}: {
  c: CampaignRow;
  tab: DetailTab;
  onTab: (t: DetailTab) => void;
}) {
  const subtitle = useSubtitle()(c);
  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-start gap-3">
        <ChannelIcon channel={c.channel} large />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg leading-tight font-semibold">{c.name}</h2>
          <p className="text-mute mt-0.5 text-[13px]">{subtitle}</p>
        </div>
      </div>
      <Tags c={c} />
      <Banner c={c} />
      <Tabs c={c} tab={tab} onTab={onTab} />
      <Body c={c} tab={tab} onTab={onTab} narrow />
      <div className="border-line mt-1 flex flex-wrap items-center gap-2 border-t pt-4">
        <Footer c={c} />
      </div>
    </div>
  );
}

function Tags({ c }: { c: CampaignRow }) {
  const words = useCampaignWords();
  return (
    <div className="flex flex-wrap gap-1.5">
      <StatusPill status={c.status} />
      {c.playKey ? (
        <Pill className="inline-flex items-center gap-1.5">
          <Zap aria-hidden className="size-3.5" />
          {words.play(c.playKey)}
        </Pill>
      ) : (
        <Pill className="inline-flex items-center gap-1.5">
          <Pencil aria-hidden className="size-3.5" />
          Own message
        </Pill>
      )}
      {c.template && (
        <Pill className="inline-flex items-center gap-1.5">
          <FileText aria-hidden className="size-3.5" />
          {c.template}
        </Pill>
      )}
      {c.variants && (
        <Pill className="inline-flex items-center gap-1.5">
          <Layers aria-hidden className="size-3.5" />
          A/B test
        </Pill>
      )}
    </div>
  );
}

function Tabs({
  c,
  tab,
  onTab,
}: {
  c: CampaignRow;
  tab: DetailTab;
  onTab: (t: DetailTab) => void;
}) {
  return (
    <PillTabs
      label="Campaign details"
      value={tab}
      onChange={onTab}
      tabs={[
        { key: "results", label: "Results" },
        { key: "people", label: "People", count: c.counts.total },
        { key: "message", label: c.message.variants ? "Messages" : "Message" },
      ]}
    />
  );
}

function BannerBox({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="bg-soft text-mute flex items-start gap-3 rounded-[18px] px-3.5 py-3 text-[13.5px] leading-normal">
      <Icon aria-hidden className="text-ink mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <b className="text-ink block text-[14.5px] font-semibold">{title}</b>
        {children}
      </div>
    </div>
  );
}

/** Where the campaign stands, in a sentence: approval, sending, booked or stopped. */
function Banner({ c }: { c: CampaignRow }) {
  const { now, rules, userId } = useCampaigns();
  const words = useCampaignWords();
  const k = c.counts;
  const tz = rules.timeZone;
  const ahead = +c.at > +now;
  switch (c.status) {
    case CampaignStatus.PENDING_APPROVAL: {
      // Only name the limit when this send is over it today: the limit can change after the
      // campaign was written, and then "over 500" for 180 people would not be true.
      const over = k.queued > rules.approvalOver;
      return c.can.approve ? (
        <BannerBox icon={Hourglass} title="Waiting for your approval">
          {int(k.queued)} of {int(k.total)} {words.aud(c.audience, k.total)} can get it
          {over
            ? `, over the ${int(rules.approvalOver)} that need a second person.`
            : ". It needs a second person to approve it."}{" "}
          {firstName(c.createdBy)} wrote it {whenText(c.createdAt, now, tz, { lower: true })}. Once
          approved it goes {ahead ? whenIn(c.at, now, tz) : "straight away, outside quiet hours"}.
        </BannerBox>
      ) : (
        <BannerBox icon={Hourglass} title="Waiting for a manager or admin">
          It goes to {int(k.queued)} {words.aud(c.audience, k.queued)}
          {over
            ? `, over the ${int(rules.approvalOver)} that need a second person to approve it.`
            : " once a second person approves it."}
        </BannerBox>
      );
    }
    case CampaignStatus.SENDING: {
      const gone = k.reached + k.failed;
      const all = gone + k.queued;
      const n = c.next;
      return (
        <BannerBox
          icon={Send}
          title={k.queued ? `Sending: ${int(gone)} of ${int(all)} gone` : `${int(gone)} gone`}
        >
          {k.queued > 0 &&
            (n?.why === "limit"
              ? `Today's limit of ${int(rules.dailyLimit)} is used, so the other ${int(k.queued)} go ${whenIn(n.at, now, tz)}.`
              : n?.why === "quiet"
                ? `Quiet hours: the other ${int(k.queued)} go ${whenIn(n.at, now, tz)}.`
                : `The other ${int(k.queued)} go in the next few minutes.`)}
          <Bar value={all ? gone / all : 1} className="bg-card mt-2" />
        </BannerBox>
      );
    }
    case CampaignStatus.SCHEDULED: {
      const why =
        c.sendTime === "BEST_TIME"
          ? `The hour your ${c.channel === "email" ? "emails" : "messages"} get the most replies, from your last 90 days.`
          : c.approvedBy !== null
            ? `Approved by ${c.approvedBy || "a manager"}.`
            : `Set by ${c.createdById === userId ? "you" : firstName(c.createdBy)}.`;
      const over =
        k.queued > rules.dailyLimit
          ? ` ${int(k.queued)} is over the daily limit of ${int(rules.dailyLimit)}, so the last ${int(k.queued - rules.dailyLimit)} go a day later.`
          : "";
      return (
        <BannerBox
          icon={Clock}
          title={ahead ? `Goes ${whenFull(c.at, tz)}` : "Goes in the next few minutes"}
        >
          {why + over}
        </BannerBox>
      );
    }
    case CampaignStatus.CANCELLED:
      return (
        <BannerBox
          icon={X}
          title={`Stopped ${whenText(c.stoppedAt ?? c.at, now, tz, { lower: true })} by ${who(c.stoppedBy, c.stoppedById, userId)}`}
        >
          {k.reached ? `${int(k.reached)} had already gone. ` : "Nobody got it. "}
          {int(k.stopped)} {plural(k.stopped, "message", "messages")} did not go.
        </BannerBox>
      );
    default:
      return null;
  }
}

function Body({
  c,
  tab,
  onTab,
  narrow,
}: {
  c: CampaignRow;
  tab: DetailTab;
  onTab: (t: DetailTab) => void;
  narrow?: boolean;
}) {
  const people = usePeople(c, tab !== "results");
  return (
    <div role="tabpanel" aria-label={TAB_LABEL[tab]} className="flex flex-col gap-3">
      {tab === "results" && <Results c={c} narrow={narrow} onTab={onTab} />}
      {tab === "people" && <People c={c} people={people} />}
      {tab === "message" && <Message c={c} people={people.state} />}
    </div>
  );
}

// ---------- Results ----------

function Box({
  icon: Icon,
  title,
  n,
  danger,
  sub,
  children,
}: {
  icon: LucideIcon;
  title: string;
  n?: number;
  danger?: boolean;
  sub?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="bg-soft min-w-0 rounded-[18px] px-4 py-3.5">
      <h3 className="mb-2.5 flex flex-wrap items-center gap-2 text-sm font-semibold">
        <Icon aria-hidden className="size-[15px]" />
        {title}
        {sub && <span className="text-mute text-xs font-normal">{sub}</span>}
        {n !== undefined && (
          <span
            className={cn(
              "ml-auto text-[15px] font-bold tabular-nums",
              danger && n > 0 && "text-danger",
            )}
          >
            {int(n)}
          </span>
        )}
      </h3>
      {children}
    </section>
  );
}

function Rows({
  rows,
  total,
}: {
  rows: readonly (readonly [string, number | string])[];
  total?: [string, number];
}) {
  return (
    <dl className="text-[13.5px]">
      {rows.map(([t, v]) => (
        <div key={t} className="flex justify-between gap-2.5 py-1">
          <dt className="text-mute min-w-0">{t}</dt>
          <dd className="font-semibold whitespace-nowrap tabular-nums">
            {typeof v === "number" ? int(v) : v}
          </dd>
        </div>
      ))}
      {total && (
        <div className="border-bar2 mt-1.5 flex justify-between gap-2.5 border-t pt-2">
          <dt className="font-semibold">{total[0]}</dt>
          <dd className="font-semibold tabular-nums">{int(total[1])}</dd>
        </div>
      )}
    </dl>
  );
}

function Reasons({
  title,
  icon,
  n,
  rows,
  empty,
  danger,
}: {
  title: string;
  icon: LucideIcon;
  n: number;
  rows: [string, number][];
  empty: string;
  danger?: boolean;
}) {
  return (
    <Box icon={icon} title={title} n={n} danger={danger}>
      {n ? <Rows rows={rows} /> : <p className="text-mute text-[13.5px]">{empty}</p>}
    </Box>
  );
}

function Note({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) {
  return (
    <p className="text-mute flex items-center gap-2 px-0.5 text-[13px]">
      <Icon aria-hidden className="size-[15px] shrink-0" />
      <span>{children}</span>
    </p>
  );
}

function Results({
  c,
  narrow,
  onTab,
}: {
  c: CampaignRow;
  narrow?: boolean;
  onTab: (t: DetailTab) => void;
}) {
  const fmt = useFormat();
  const words = useCampaignWords();
  const k = c.counts;
  const grid = cn(
    "grid gap-3 [&>:last-child:nth-child(odd)]:col-span-full",
    !narrow && "sm:grid-cols-2",
  );
  if (!k.reached) {
    const pre =
      c.status === CampaignStatus.PENDING_APPROVAL ||
      c.status === CampaignStatus.SCHEDULED ||
      c.status === CampaignStatus.DRAFT;
    return (
      <>
        <div className={grid}>
          <Box icon={Users} title="Who gets it">
            <Rows
              rows={[
                ["Picked", k.total],
                ["Held back", k.held],
                ...(k.stopped ? ([["Stopped before they went", k.stopped]] as const) : []),
              ]}
              total={[pre ? "Will get it" : "Got it", pre ? k.queued : 0]}
            />
          </Box>
          <Reasons
            title="Held back"
            icon={Hourglass}
            n={k.held}
            rows={c.held}
            empty="Nobody is held back."
          />
        </div>
        {c.variants && <AbBox c={c} />}
        {pre && (
          <Note icon={Info}>
            Results show here once it goes: sent, delivered, replies, opt-outs and new {words.leads}
            .
          </Note>
        )}
      </>
    );
  }
  return (
    <>
      <Funnel c={c} />
      <Silent c={c} />
      <div className={grid}>
        <Reasons
          title="Held back"
          icon={Hourglass}
          n={k.held}
          rows={c.held}
          empty="Nobody was held back."
        />
        <Reasons
          title="Failed"
          icon={CircleAlert}
          n={k.failed}
          rows={c.failed}
          empty="None failed."
          danger
        />
        <Box icon={X} title="Opted out" n={k.optedOut}>
          <p className="text-mute text-[13.5px] leading-normal">
            {k.optedOut
              ? `${int(k.optedOut)} replied STOP and ${plural(k.optedOut, "is", "are")} now on the do-not-contact list, so no campaign reaches ${plural(k.optedOut, "them", "them")} again.`
              : "Nobody opted out."}
            {k.optedOut > 0 && (
              <>
                {" "}
                <button
                  type="button"
                  onClick={() => onTab("people")}
                  className="text-ink font-semibold underline underline-offset-2"
                >
                  See who
                </button>
              </>
            )}
          </p>
        </Box>
        {c.value && (
          <Box
            icon={TrendingUp}
            title={`Value from these ${c.audience === "leads" ? "conversions" : `new ${words.leads}`}`}
          >
            <Rows
              rows={[
                ["Open", fmt.value(c.value.open)],
                ["Won", fmt.value(c.value.won)],
              ]}
            />
          </Box>
        )}
      </div>
      {c.variants && <AbBox c={c} />}
    </>
  );
}

function Funnel({ c }: { c: CampaignRow }) {
  const fmt = useFormat();
  const words = useCampaignWords();
  const k = c.counts;
  const tot = k.total || 1;
  const out = outOf(c);
  const rows: { label: string; n: number; rate: string; of: string; title: string }[] = [
    {
      label: "Sent",
      n: k.reached,
      rate: ratePct(k.reached, k.total),
      of: `of ${int(k.total)}`,
      title: "Messages that went: sent or delivered",
    },
    {
      label: "Delivered",
      n: k.delivered,
      rate: ratePct(k.delivered, k.reached),
      of: "of sent",
      title: "A delivery receipt came back",
    },
    {
      label: "Replied",
      n: k.replied,
      rate: ratePct(k.replied, k.reached),
      of: "of sent",
      title: "The reply rate: replies as a share of messages sent",
    },
    {
      label: words.out(c.audience),
      n: out,
      rate: c.audience === "leads" ? ratePct(out, k.reached) : ratePct(out, k.replied),
      of: c.audience === "leads" ? "of sent" : "of replies",
      title: words.outTitle(c.audience),
    },
  ];
  return (
    <Box
      icon={ChartColumn}
      title="What happened"
      sub={
        c.status === CampaignStatus.SENDING ? "so far" : `since ${fmt.date(c.at, { year: false })}`
      }
    >
      <ul className="flex flex-col gap-1.5">
        {rows.map((r, i) => (
          <li key={r.label} title={r.title} className="flex items-center gap-2.5 text-[13px]">
            <span className="text-mute w-[78px] shrink-0 sm:w-[92px]">{r.label}</span>
            <span className="min-w-0 flex-1">
              <span
                className={cn(
                  "flex h-[30px] min-w-[46px] items-center justify-end rounded-full px-2.5 text-xs font-bold tabular-nums",
                  i === rows.length - 1 ? "bg-ink text-shell" : "bg-chart-3",
                )}
                style={{ width: `${Math.max(18, (r.n / tot) * 100)}%` }}
              >
                {int(r.n)}
              </span>
            </span>
            <span className="text-mute w-[58px] shrink-0 text-right text-[11.5px] leading-tight">
              <b className="text-ink block text-[13px] tabular-nums">{r.rate}</b>
              {r.of}
            </span>
          </li>
        ))}
      </ul>
    </Box>
  );
}

function Silent({ c }: { c: CampaignRow }) {
  const words = useCampaignWords();
  const act = useCampaignActions();
  if (c.audience !== "leads" || c.status !== CampaignStatus.SENT || !c.silent) return null;
  const n = c.silent;
  return (
    <div className="bg-soft text-mute flex flex-wrap items-start gap-3 rounded-[18px] px-3.5 py-3 text-[13.5px] leading-normal">
      <Snail aria-hidden className="text-ink mt-0.5 size-4 shrink-0" />
      <div className="min-w-[200px] flex-1">
        <b className="text-ink block text-[14.5px] font-semibold">
          {int(n)} {n === 1 ? words.lead : words.leads} {plural(n, "has", "have")} not replied in a
          week
        </b>
        {plural(n, "It is", "They are")} still open. Give {plural(n, "it", "them")} one more try, or
        close {plural(n, "it", "them")} with this campaign as the reason.
      </div>
      <div className="flex flex-wrap gap-1.5 self-center">
        {c.can.followUp && (
          <AppButton
            size="sm"
            variant="tertiary"
            icon={Repeat}
            className="bg-card"
            onClick={() => act.followUp(c, "sequence")}
          >
            Follow up
          </AppButton>
        )}
        {c.can.disqualify && (
          <AppButton
            size="sm"
            variant="tertiary"
            icon={X}
            className="bg-card"
            onClick={() => act.askDisqualify(c)}
          >
            Disqualify {int(n)}
          </AppButton>
        )}
      </div>
    </div>
  );
}

function AbBox({ c }: { c: CampaignRow }) {
  const act = useCampaignActions();
  const arms = c.variants ?? [];
  const [a, b] = arms;
  if (!a || !b) return null;
  const v = abVerdict(a, b);
  const lead = "lead" in v ? v.lead : null;
  const clear = v.kind === "clear";
  return (
    <Box icon={Layers} title="A/B test" sub="reply rate by version">
      <ul className="flex flex-col gap-2">
        {arms.map((arm) => {
          const win = c.winner === arm.key;
          const ahead = c.winner ? win : lead === arm.key;
          const rate = arm.sent ? arm.replied / arm.sent : 0;
          return (
            <li
              key={arm.key}
              className="grid grid-cols-[76px_minmax(0,1fr)_72px] items-center gap-2.5 text-[13px] sm:grid-cols-[84px_minmax(0,1fr)_84px]"
            >
              <span className="inline-flex items-center gap-1.5 font-semibold whitespace-nowrap">
                Version {arm.key}
                {win && <Trophy aria-label="Winner" className="size-3.5" />}
              </span>
              <span
                role="img"
                aria-label={`Version ${arm.key}: ${arm.sent ? ratePct(arm.replied, arm.sent) : "not sent"}`}
                className="bg-card h-[22px] overflow-hidden rounded-full"
              >
                <i
                  className={cn("block h-full rounded-full", ahead ? "bg-ink" : "bg-chart-2")}
                  style={{ width: `${Math.round(rate * 100)}%` }}
                />
              </span>
              <span className="text-mute text-right text-xs leading-tight whitespace-nowrap">
                <b className="text-ink block text-[13.5px] tabular-nums">
                  {arm.sent ? ratePct(arm.replied, arm.sent) : "Not sent"}
                </b>
                {arm.sent ? `${int(arm.replied)} of ${int(arm.sent)}` : ""}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="text-mute mt-2.5 text-[13px] leading-normal">
        {c.winner ? (
          <>
            <b className="text-ink">Winner: version {c.winner}</b>, picked by hand. Nothing switches
            by itself; start the next one from it.
          </>
        ) : (
          abVerdictText(v, c.counts.queued)
        )}
      </p>
      {c.can.pickWinner && lead && (
        <div className="mt-2.5">
          <AppButton
            size="sm"
            variant="tertiary"
            icon={Trophy}
            className="bg-card"
            disabled={act.busy}
            onClick={() => act.pickWinner(c, lead)}
          >
            {clear ? `Pick ${lead} as the winner` : `Pick ${lead} anyway`}
          </AppButton>
        </div>
      )}
    </Box>
  );
}

// ---------- People ----------

type PeopleState = CampaignPerson[] | "loading" | "error";
type PeopleData = { state: PeopleState; retry: () => void };

/** The campaign's people, loaded when a tab needs them and again when its counts move. */
function usePeople(c: CampaignRow, wanted: boolean): PeopleData {
  const key = `${c.id}:${c.status}:${c.counts.reached}:${c.counts.replied}:${c.counts.optedOut}:${c.counts.queued}`;
  const [state, setState] = useState<{ key: string; data: PeopleState }>({
    key: "",
    data: "loading",
  });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!wanted || state.key === key) return;
    let live = true;
    setState({ key, data: "loading" });
    campaignPeopleAction(c.id).then((r) => {
      if (live) setState({ key, data: r.ok ? r.data : "error" });
    });
    return () => {
      live = false;
    };
    // `state.key` is read to skip a reload; reloading follows `key` and `attempt` only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, key, c.id, attempt]);
  return {
    state: state.key === key ? state.data : "loading",
    retry: () => {
      setState({ key: "", data: "loading" });
      setAttempt((n) => n + 1);
    },
  };
}

const BUCKET_COUNT: Record<SendBucket, (k: CampaignRow["counts"]) => number> = {
  REPLIED: (k) => k.replied,
  OPTED: (k) => k.optedOut,
  NOREPLY: (k) => k.noReply,
  FAILED: (k) => k.failed,
  HELD: (k) => k.held + k.stopped,
  QUEUED: (k) => k.queued,
};
const PEOPLE_MAX = 100;

function People({ c, people }: { c: CampaignRow; people: PeopleData }) {
  const state = people.state;
  const { now, rules } = useCampaigns();
  const [filter, setFilter] = useState<SendBucket | "ALL">("ALL");
  const pills = [
    { key: "ALL" as const, label: "All", n: c.counts.total },
    ...SEND_BUCKETS.map((b) => ({
      key: b.key,
      label: b.label,
      n: BUCKET_COUNT[b.key](c.counts),
    })).filter((p) => p.n > 0),
  ];
  const cur = pills.some((p) => p.key === filter) ? filter : "ALL";
  if (state === "loading")
    return (
      <div aria-busy="true" aria-label="Loading people">
        <GhostRows count={4} />
      </div>
    );
  if (state === "error")
    return (
      <ErrorState
        title="The people did not load"
        text="This is usually a dropped connection. Nothing was sent or stopped because of it."
        onRetry={people.retry}
      />
    );
  const list = cur === "ALL" ? state : state.filter((p) => p.bucket === cur);
  const shown = list.slice(0, PEOPLE_MAX);
  const tz = rules.timeZone;
  const when = (d: Date | null) => (d ? whenText(d, now, tz) : "");
  return (
    <>
      <div
        role="group"
        aria-label="Show people by status"
        className="-m-0.5 flex [scrollbar-width:none] gap-1.5 overflow-x-auto p-0.5"
      >
        {pills.map((p) => (
          <button
            key={p.key}
            type="button"
            aria-pressed={cur === p.key}
            onClick={() => setFilter(p.key)}
            className={cn(
              "inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold whitespace-nowrap transition-colors",
              cur === p.key ? "bg-ink text-shell" : "bg-soft hover:bg-line",
            )}
          >
            {p.label}
            <span
              className={cn("text-xs tabular-nums", cur === p.key ? "opacity-70" : "text-mute")}
            >
              {int(p.n)}
            </span>
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="text-mute text-sm">Nobody here.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {shown.map((p) => {
            const [head, sub, bad]: [string, string, boolean] =
              p.bucket === "REPLIED"
                ? ["Replied", when(p.repliedAt), false]
                : p.bucket === "OPTED"
                  ? [
                      "Opted out",
                      `Replied STOP ${p.optedOutAt ? whenText(p.optedOutAt, now, tz, { lower: true }) : ""}`,
                      false,
                    ]
                  : p.bucket === "NOREPLY"
                    ? [p.delivered ? "Delivered" : "Sent, no receipt yet", when(p.sentAt), false]
                    : p.bucket === "FAILED"
                      ? ["Failed", p.reason ?? "", true]
                      : p.bucket === "HELD"
                        ? [
                            p.reason === STOPPED_REASON ? "Did not go" : "Held back",
                            p.reason ?? "",
                            false,
                          ]
                        : [
                            "Queued",
                            `Goes ${whenText(c.next?.at ?? (+c.at > +now ? c.at : now), now, tz, { lower: true })}`,
                            false,
                          ];
            const inner = (
              <>
                <EntityAvatar name={p.name} size={32} className="bg-card" />
                <span className="min-w-0">
                  <b className="block truncate text-[13.5px] font-semibold">{p.name}</b>
                  <small className="text-mute block truncate text-xs">
                    {[p.org, p.address].filter(Boolean).join(" · ")}
                  </small>
                </span>
                <span className="text-mute col-start-2 text-xs leading-snug sm:col-start-3 sm:text-right">
                  <b
                    className={cn(
                      "text-ink flex items-center gap-1.5 text-[13px] font-semibold sm:justify-end",
                      bad && "text-danger",
                    )}
                  >
                    {p.variant && <Tag title={`Got version ${p.variant}`}>{p.variant}</Tag>}
                    {head}
                  </b>
                  {sub}
                </span>
              </>
            );
            const row =
              "bg-soft grid grid-cols-[32px_minmax(0,1fr)] items-center gap-x-2.5 gap-y-1 rounded-[14px] px-3 py-2 sm:grid-cols-[32px_minmax(0,1fr)_auto]";
            return (
              <li key={p.id}>
                {p.href ? (
                  <Link href={p.href} className={cn(row, "hover:bg-line transition-colors")}>
                    {inner}
                  </Link>
                ) : (
                  <div className={row}>{inner}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {list.length > shown.length && (
        <p className="text-mute px-1 text-[12.5px]">
          Showing {int(shown.length)} of {int(list.length)}. Each person&apos;s message and reply is
          on their own timeline too.
        </p>
      )}
    </>
  );
}

// ---------- Message ----------

function Message({ c, people }: { c: CampaignRow; people: PeopleState }) {
  const { now, rules } = useCampaigns();
  const words = useCampaignWords();
  const [example, setExample] = useState(false);
  const list = Array.isArray(people) ? people : [];
  const person = list.find((p) => p.bucket === "REPLIED") ?? list[0] ?? null;
  const label: Record<string, string> = Object.fromEntries(
    MERGE_FIELDS.map((f) => [f.key, f.label]),
  );
  label.contact_first_name = "First name";
  label.company = words.Account === "Account" ? "Company" : words.Account;
  const value: Record<string, string> = person
    ? {
        contact_first_name: firstName(person.name),
        company: person.org,
        sender_name: c.createdBy,
      }
    : {};
  const fill = (text: string) =>
    text.split(/(\{\{\s*\w+\s*\}\})/).map((part, i) => {
      const m = part.match(/^\{\{\s*(\w+)\s*\}\}$/);
      if (!m) return <span key={i}>{part}</span>;
      const key = m[1]!;
      if (example && value[key]) return <span key={i}>{value[key]}</span>;
      return (
        <span
          key={i}
          className="bg-card ring-line inline-block rounded-full px-2 text-[12.5px] leading-[21px] font-semibold whitespace-nowrap ring-1 ring-inset"
        >
          {label[key] ?? key}
        </span>
      );
    });
  const blocks = c.message.variants
    ? c.message.variants.map((v) => ({
        label: `Version ${v.key}`,
        subject: v.subject || c.message.subject,
        body: v.body || c.message.body,
      }))
    : [{ label: "", subject: c.message.subject, body: c.message.body }];
  const parts =
    c.channel === "sms"
      ? smsSize(c.message.body.replace(/\{\{\s*\w+\s*\}\}/g, "Xxxxxxxx")).segments
      : 0;
  const tz = rules.timeZone;
  const meta: [string, string][] = [
    [
      "Channel",
      `${c.channel === "sms" ? "SMS" : c.channel === "email" ? "Email" : "WhatsApp"}${
        parts ? `, about ${parts} SMS ${plural(parts, "part", "parts")} per person` : ""
      }`,
    ],
    [
      "Written from",
      c.template
        ? `The template "${c.template}"`
        : c.playKey
          ? `The play's own message: ${words.play(c.playKey)}`
          : "Written for this campaign",
    ],
    [
      "Send time",
      c.sendTime === "BEST_TIME"
        ? "Best time: the hour people reply most"
        : c.sendTime === "SCHEDULED"
          ? "At a set time"
          : "As soon as possible, outside quiet hours",
    ],
    ["Created", `${whenText(c.createdAt, now, tz)} by ${c.createdBy || "a former member"}`],
  ];
  if (c.approvedBy !== null) meta.push(["Approved by", c.approvedBy || "a former member"]);
  if (c.testSentAt) meta.push(["Test", `Sent ${whenText(c.testSentAt, now, tz, { lower: true })}`]);
  return (
    <>
      {person && (
        <div
          role="group"
          aria-label="Show the message"
          className="bg-soft flex w-fit rounded-full p-1"
        >
          {[
            { on: false, text: "With fields" },
            { on: true, text: `As ${firstName(person.name)} sees it` },
          ].map((o) => (
            <button
              key={o.text}
              type="button"
              aria-pressed={example === o.on}
              onClick={() => setExample(o.on)}
              className={cn(
                "h-8 rounded-full px-3.5 text-[13px] font-semibold transition-colors",
                example === o.on ? "bg-ink text-shell" : "text-mute hover:text-ink",
              )}
            >
              {o.text}
            </button>
          ))}
        </div>
      )}
      {blocks.map((b) => (
        <div key={b.label || "message"} className="bg-soft rounded-[18px] px-4 py-3.5">
          {b.label && (
            <div className="text-mute mb-2 flex items-center gap-2 text-[12.5px] font-semibold">
              <Layers aria-hidden className="size-3.5" />
              {b.label}
            </div>
          )}
          {b.subject && c.channel !== "sms" && (
            <div className="mb-1.5 text-[14.5px] font-semibold">{fill(b.subject)}</div>
          )}
          <div className="text-sm leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap">
            {fill(b.body)}
          </div>
        </div>
      ))}
      <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3.5 gap-y-1.5 text-[13.5px]">
        {meta.map(([t, v]) => (
          <div key={t} className="contents">
            <dt className="text-mute">{t}</dt>
            <dd className="[overflow-wrap:anywhere]">{v}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

// ---------- Footer ----------

function Hint({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) {
  return (
    <span className="text-mute inline-flex items-center gap-1.5 text-[13px]">
      <Icon aria-hidden className="size-[15px] shrink-0" />
      {children}
    </span>
  );
}

/** What can be done with the campaign now, by its status. */
function Footer({ c, onClose }: { c: CampaignRow; onClose?: () => void }) {
  const { now, rules, userId, manager } = useCampaigns();
  const act = useCampaignActions();
  const k = c.counts;
  const stop = (label: string) =>
    c.can.stop ? (
      <AppButton
        size="sm"
        variant="destructive"
        icon={X}
        disabled={act.busy}
        onClick={() => act.askStop(c)}
      >
        {label}
      </AppButton>
    ) : null;
  const test = (primary: boolean) =>
    c.can.test ? (
      <AppButton
        size="sm"
        variant={primary ? "primary" : "tertiary"}
        icon={Send}
        disabled={act.busy}
        onClick={() => act.test(c)}
        className={primary ? "max-sm:flex-1" : undefined}
      >
        Send me a test
      </AppButton>
    ) : null;
  const sp = <span className="flex-1 max-sm:hidden" />;
  switch (c.status) {
    case CampaignStatus.PENDING_APPROVAL:
      return (
        <div className="flex w-full flex-wrap items-center gap-2">
          {stop("Stop")}
          {sp}
          {c.can.approve ? (
            <>
              {test(false)}
              <AppButton
                size="sm"
                icon={Check}
                disabled={act.busy}
                onClick={() => act.approve(c)}
                className="max-sm:flex-1"
              >
                Approve
              </AppButton>
            </>
          ) : (
            <>
              <Hint icon={Hourglass}>A manager or admin approves it</Hint>
              {test(false)}
            </>
          )}
        </div>
      );
    case CampaignStatus.SCHEDULED:
      return (
        <div className="flex w-full flex-wrap items-center gap-2">
          {stop("Stop")}
          {sp}
          {test(true)}
        </div>
      );
    case CampaignStatus.SENDING:
      return (
        <div className="flex w-full flex-wrap items-center gap-2">
          {stop("Stop sending")}
          {sp}
          {c.next && k.queued > 0 && (
            <Hint icon={Clock}>
              Next messages {whenText(c.next.at, now, rules.timeZone, { lower: true })}
            </Hint>
          )}
        </div>
      );
    case CampaignStatus.SENT:
      if (!k.noReply)
        return <Hint icon={CircleCheck}>Everyone it reached has replied or opted out</Hint>;
      if (!c.can.followUp)
        return (
          <Hint icon={Info}>
            {firstName(c.createdBy)} can follow up the {int(k.noReply)} who did not reply
          </Hint>
        );
      return (
        <div className="flex w-full flex-wrap items-center gap-2">
          <Hint icon={Info}>A message, a sequence or calls</Hint>
          {sp}
          <AppButton
            size="sm"
            icon={Repeat}
            onClick={() => act.followUp(c)}
            className="max-sm:flex-1"
          >
            Follow up the {int(k.noReply)} who did not reply
          </AppButton>
        </div>
      );
    case CampaignStatus.CANCELLED: {
      const recent =
        c.stoppedAt !== null &&
        +now - +c.stoppedAt < UNDO_STOP_MINUTES * 60_000 &&
        (c.createdById === userId || manager);
      return (
        <div className="flex w-full flex-wrap items-center gap-2">
          <Hint icon={Info}>
            {recent ? "Stopped a moment ago" : "A stopped campaign does not restart"}
          </Hint>
          {sp}
          {recent && (
            <AppButton
              size="sm"
              variant="tertiary"
              icon={Undo2}
              disabled={act.busy}
              onClick={() => act.resume(c)}
            >
              Undo stop
            </AppButton>
          )}
          {onClose && (
            <AppButton size="sm" variant="secondary" onClick={onClose}>
              Close
            </AppButton>
          )}
        </div>
      );
    }
    default:
      return <Hint icon={Pencil}>Not booked to go</Hint>;
  }
}
