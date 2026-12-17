"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarDays, Clock, List, Plus, Zap } from "lucide-react";

import { SectionHeader } from "@/components/shell/section-header";
import { AppButton } from "@/components/shared/app-button";
import { useOpenParam } from "@/components/shared/docked-drawer";
import { EmptyState, LoaderPill } from "@/components/shared/page-states";
import { useViewParam, ViewSwitch } from "@/components/shared/view-switch";
import { cn } from "@/lib/utils";
import type { TeamStat, TemplateStat } from "@/modules/campaigns/queries";
import type { SequenceRow } from "@/modules/campaigns/sequences";
import {
  ratePct,
  rulesLine,
  type CampaignFilters,
  type CommsSettings,
  type MonthRef,
} from "@/modules/campaigns/service";
import type { CampaignRow } from "@/modules/campaigns/types";

import { ComposeFlow } from "../messages/compose-flow";
import { CampaignActions } from "./campaign-actions";
import { CampaignCalendar } from "./campaign-calendar";
import { CampaignModal, type DetailTab } from "./campaign-detail";
import { CampaignList } from "./campaign-list";
import { CampaignsProvider, int, useCampaignWords } from "./campaign-bits";
import { SequencesTab } from "./sequences-tab";

const card = "bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]";
const VIEWS = ["list", "calendar"] as const;
const VIEW_OPTIONS = [
  { key: "list" as const, label: "List", icon: List },
  { key: "calendar" as const, label: "Calendar", icon: CalendarDays },
];

type Sub = "campaigns" | "sequences" | "team";

/**
 * Campaigns (Communications): every campaign by where it stands, as a list grouped by status
 * (option A) or a month calendar (option C), behind the shared view switch (`?layout=calendar`).
 * A campaign opens in the detail modal (`?open=`) with its results, its people and its message.
 * The Sequences and Team results tabs are kept; New campaign opens the composer here.
 */
export function CampaignsView({
  campaigns,
  month,
  now,
  rules,
  userId,
  manager,
  admin,
  team,
  sequences,
  templates,
  stages,
  settings,
}: {
  campaigns: CampaignRow[];
  month: MonthRef;
  now: Date;
  rules: CommsSettings;
  userId: string;
  manager: boolean;
  /** Admins change the messaging rules from the page's gear. */
  admin: boolean;
  team: { people: TeamStat[]; plays: TemplateStat[] };
  sequences: SequenceRow[];
  templates: { id: string; name: string; channel: string }[];
  /** E21-14: the pipeline's stages, for a sequence's trigger and branches. */
  stages: { key: string; name: string }[];
  /** The page settings gear (admins), rendered on the server. */
  settings: React.ReactNode;
}) {
  return (
    <CampaignsProvider value={{ now, rules, userId, manager }}>
      <CampaignActions sequences={sequences}>
        <Page
          campaigns={campaigns}
          month={month}
          rules={rules}
          manager={manager}
          admin={admin}
          team={team}
          sequences={sequences}
          templates={templates}
          stages={stages}
          settings={settings}
        />
      </CampaignActions>
    </CampaignsProvider>
  );
}

function Page({
  campaigns,
  month,
  rules,
  manager,
  admin,
  team,
  sequences,
  templates,
  stages,
  settings,
}: {
  campaigns: CampaignRow[];
  month: MonthRef;
  rules: CommsSettings;
  manager: boolean;
  admin: boolean;
  team: { people: TeamStat[]; plays: TemplateStat[] };
  sequences: SequenceRow[];
  templates: { id: string; name: string; channel: string }[];
  stages: { key: string; name: string }[];
  settings: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const words = useCampaignWords();
  const [sub, setSub] = useState<Sub>("campaigns");
  const [view, setView] = useViewParam(VIEWS);
  const [switching, startSwitch] = useTransition();
  const [openParam, setOpenParam] = useOpenParam();
  // The modal opens at once; the URL follows (a shared link or a reload lands on it).
  const [opened, setOpened] = useState<string | null>(openParam);
  const [detailTab, setDetailTab] = useState<DetailTab>("results");
  const [filters, setFilters] = useState<CampaignFilters>({ q: "", channel: "all", mine: false });
  const [composeOpen, setComposeOpen] = useState(false);
  const [newSequence, setNewSequence] = useState(0);

  useEffect(() => setOpened(openParam), [openParam]);

  const open = (id: string | null, tab?: DetailTab) => {
    setOpened(id);
    if (id) setDetailTab(tab ?? "results");
    setOpenParam(id);
  };
  const openRow = opened ? (campaigns.find((c) => c.id === opened) ?? null) : null;

  const settingsHref = (() => {
    const q = new URLSearchParams(params.toString());
    q.set("settings", "comms");
    return `${pathname}?${q.toString()}`;
  })();
  const rulesText = rulesLine(rules);

  const hero =
    sub === "sequences" && manager ? (
      <AppButton variant="hero" icon={Plus} onClick={() => setNewSequence((n) => n + 1)}>
        New sequence
      </AppButton>
    ) : (
      <AppButton variant="hero" icon={Plus} onClick={() => setComposeOpen(true)}>
        New campaign
      </AppButton>
    );

  const subTabs: { key: Sub; label: string; n: number | null }[] = [
    { key: "campaigns", label: "Campaigns", n: view === "list" ? campaigns.length : null },
    { key: "sequences", label: "Sequences", n: sequences.length },
    { key: "team", label: "Team results", n: null },
  ];

  return (
    <>
      <SectionHeader
        actions={
          <div className="flex items-center gap-2">
            {hero}
            {settings}
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2.5">
        <div
          role="tablist"
          aria-label="Campaign views"
          className="bg-card flex gap-1 rounded-full p-1"
        >
          {subTabs.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={sub === t.key}
              onClick={() => setSub(t.key)}
              className={cn(
                "flex h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold whitespace-nowrap sm:px-4",
                sub === t.key ? "bg-ink text-shell" : "text-mute hover:text-ink",
              )}
            >
              {t.label}
              {t.n !== null && (
                <span
                  className={cn("text-xs tabular-nums", sub === t.key ? "opacity-70" : "text-mute")}
                >
                  {int(t.n)}
                </span>
              )}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        {admin ? (
          <Link
            href={settingsHref}
            scroll={false}
            title="Messaging rules"
            className="text-mute hover:text-ink hover:bg-card hidden items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[13px] whitespace-nowrap transition-colors md:inline-flex"
          >
            <Clock aria-hidden className="size-[15px]" />
            {rulesText}
          </Link>
        ) : (
          <span className="text-mute hidden items-center gap-1.5 px-2.5 text-[13px] md:inline-flex">
            <Clock aria-hidden className="size-[15px]" />
            {rulesText}
          </span>
        )}
        {sub === "campaigns" && (
          <>
            <ViewSwitch
              options={VIEW_OPTIONS}
              value={view}
              onChange={(v) => startSwitch(() => setView(v))}
              label="Show campaigns as"
              className="max-md:hidden"
            />
            <ViewSwitch
              options={VIEW_OPTIONS}
              value={view}
              onChange={(v) => startSwitch(() => setView(v))}
              label="Show campaigns as"
              compact
              className="md:hidden"
            />
          </>
        )}
      </div>

      {sub === "campaigns" && (
        <div
          className={cn("relative flex flex-col gap-3", switching && "opacity-60")}
          aria-busy={switching}
        >
          {switching && (
            <div className="absolute inset-x-0 top-6 z-10 flex justify-center">
              <LoaderPill label={view === "list" ? "Loading the calendar" : "Loading the list"} />
            </div>
          )}
          {view === "calendar" ? (
            <CampaignCalendar
              rows={campaigns}
              month={month}
              sequences={sequences}
              filters={filters}
              onFilters={setFilters}
              onOpen={open}
              onSequences={() => setSub("sequences")}
            />
          ) : campaigns.length === 0 ? (
            <section className={card}>
              <EmptyState
                title="No campaigns yet"
                text={`Send one message to many ${words.aud("contacts", 2)} or ${words.leads} at once, by SMS, email or WhatsApp. Start from a suggested play and Brutus helps you write it.`}
                actions={
                  <AppButton icon={Zap} onClick={() => setComposeOpen(true)}>
                    Start a campaign
                  </AppButton>
                }
              />
            </section>
          ) : (
            <CampaignList rows={campaigns} filters={filters} onFilters={setFilters} onOpen={open} />
          )}
        </div>
      )}
      {sub === "sequences" && (
        <SequencesTab
          sequences={sequences}
          templates={templates}
          stages={stages}
          manager={manager}
          newRequest={newSequence}
        />
      )}
      {sub === "team" && <Team team={team} onStart={() => setComposeOpen(true)} />}

      <CampaignModal
        c={openRow}
        open={!!openRow}
        tab={detailTab}
        onTab={setDetailTab}
        onClose={() => open(null)}
      />

      <ComposeFlow
        open={composeOpen}
        canAddContact={false}
        onClose={() => setComposeOpen(false)}
        onAddContact={() => setComposeOpen(false)}
        onOpenConversation={(id) => {
          setComposeOpen(false);
          router.push(`/messages?c=${encodeURIComponent(id)}`);
        }}
        onSent={() => router.refresh()}
      />
    </>
  );
}

function Team({
  team,
  onStart,
}: {
  team: { people: TeamStat[]; plays: TemplateStat[] };
  onStart: () => void;
}) {
  const words = useCampaignWords();
  if (team.people.length === 0)
    return (
      <section className={card}>
        <EmptyState
          title="No results yet"
          text="Once campaigns go out, reply rates by person and by play show here for the last 90 days."
          actions={
            <AppButton icon={Plus} onClick={onStart}>
              New campaign
            </AppButton>
          }
        />
      </section>
    );
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <section className={card} aria-labelledby="people-h">
        <h2 id="people-h" className="text-lg font-semibold">
          By person, last 90 days
        </h2>
        <Table
          head={["Person", "Campaigns", "Sent", "Reply rate"]}
          rows={team.people.map((p) => [p.name, p.campaigns, p.sent, ratePct(p.replied, p.sent)])}
        />
      </section>
      <section className={card} aria-labelledby="plays-h">
        <h2 id="plays-h" className="text-lg font-semibold">
          By play
        </h2>
        <Table
          head={["Play", "Sent", "Replied", "Reply rate"]}
          rows={team.plays.map((p) => [
            p.key ? words.play(p.key) : p.name,
            p.sent,
            p.replied,
            ratePct(p.replied, p.sent),
          ])}
        />
      </section>
    </div>
  );
}

function Table({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-mute text-left text-xs">
            {head.map((h, i) => (
              <th key={h} className={cn("pb-2 font-semibold", i > 0 && "text-right")}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={String(r[0])} className="border-line border-t">
              {r.map((c, i) => (
                <td key={i} className={cn("py-2", i > 0 && "text-right tabular-nums")}>
                  {typeof c === "number" ? int(c) : c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
