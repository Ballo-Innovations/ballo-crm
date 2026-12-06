import Link from "next/link";
import { cache } from "react";

import type { SessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import { campaignCounts, contactedToday, todayContacts } from "@/modules/campaigns/queries";
import {
  CAMPAIGN_KEYS,
  GOAL_LABEL,
  initialsOf,
  TODAY_TAG,
  todayBriefing,
} from "@/modules/campaigns/service";

import { BriefingCard } from "./briefing-card";

// One load per request, shared by the briefing card and the two columns below the KPIs.
const loadToday = cache(async (user: SessionUser) => {
  const people = await todayContacts(user);
  const contacted = await contactedToday(user, people);
  return { people, contacted };
});

function greetingFor(name: string, now = new Date()): string {
  const hour = (now.getUTCHours() + 2) % 24; // Africa/Lusaka
  const part = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const first = name.split(/\s+/)[0];
  return first ? `${part}, ${first}` : part;
}

/** The dark briefing card. Renders nothing for a role that cannot message, or on a load error. */
export async function TodayBriefing({ user }: { user: SessionUser }) {
  if (!can(user, "engagement.log")) return null;
  const data = await loadToday(user).catch(() => null);
  if (!data) return null;
  const b = todayBriefing(data.people, data.contacted);
  return (
    <BriefingCard
      greeting={greetingFor(user.name)}
      headline={b.headline}
      detail={b.detail}
      ring={
        b.total
          ? {
              value: b.done / b.total,
              label: `${b.done}/${b.total}`,
              caption: "reached",
              aria: `${b.done} of ${b.total} people on today's list reached`,
            }
          : undefined
      }
      next={b.total > b.done ? { label: "Start my list", href: "#today-h" } : undefined}
    />
  );
}

const TONE = {
  ink: "bg-ink text-shell",
  signal: "bg-signal text-signal-fg",
  danger: "bg-danger/10 text-danger",
  soft: "bg-soft",
} as const;

/** People to contact today (left) and the campaigns worth running, ranked (right). */
export async function TodayColumns({ user }: { user: SessionUser }) {
  if (!can(user, "engagement.log")) return null;
  const [today, campaigns] = await Promise.all([
    loadToday(user).catch(() => null),
    campaignCounts(user, CAMPAIGN_KEYS).catch(() => []),
  ]);
  const people = today?.people ?? [];
  if (!people.length && !campaigns.length) return null;
  const ranked = [...campaigns].sort((a, b) => b.count - a.count);
  const max = ranked[0]?.count ?? 1;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section
        aria-labelledby="today-h"
        className="bg-card rounded-card flex scroll-mt-4 flex-col gap-1 p-4 md:p-[26px]"
      >
        <h2 id="today-h" className="text-lg font-semibold">
          People to contact today
        </h2>
        <p className="text-mute mb-2 text-sm">
          Ranked by urgency: renewals, deals closing, customers at risk, new leads.
        </p>
        {people.length ? (
          <ol className="divide-line flex flex-col divide-y">
            {people.map((p) => {
              const tag = TODAY_TAG[p.playKey];
              const done = today?.contacted.has(p.id);
              return (
                <li key={p.id}>
                  <Link
                    href={p.href}
                    data-testid="today-person"
                    className={cn(
                      "hover:bg-soft -mx-2 flex items-center gap-3 rounded-2xl px-2 py-2.5 transition-colors",
                      done && "opacity-50",
                    )}
                  >
                    <span
                      aria-hidden
                      className="bg-soft grid size-9 shrink-0 place-items-center rounded-full text-xs font-semibold"
                    >
                      {initialsOf(p.name)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">
                        {p.name}
                        {done && <span className="text-mute font-normal"> · reached today</span>}
                      </span>
                      <span className="text-mute block truncate text-xs">{p.detail}</span>
                    </span>
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold",
                        TONE[tag.tone],
                      )}
                    >
                      {tag.label}
                    </span>
                    <span className="text-mute hidden w-48 shrink-0 truncate text-right text-xs sm:block">
                      {p.reason}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="text-mute text-sm">Nobody needs a message today.</p>
        )}
      </section>

      <section
        aria-labelledby="campaigns-h"
        data-testid="campaign-prompts"
        className="bg-card rounded-card flex flex-col gap-1 p-4 md:p-[26px]"
      >
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="campaigns-h" className="text-lg font-semibold">
            Campaigns worth running
          </h2>
          <Link href="/messages" className="text-mute text-xs font-semibold hover:underline">
            All campaigns
          </Link>
        </div>
        {ranked.length ? (
          <ol className="mt-2 flex flex-col gap-1">
            {ranked.map((c) => (
              <li key={c.key}>
                <Link
                  href={`/messages?campaign=${c.key}`}
                  title={c.why}
                  className="hover:bg-soft -mx-2 flex items-center gap-3 rounded-2xl px-2 py-2 transition-colors"
                >
                  <span className="w-8 shrink-0 text-right text-lg font-bold tabular-nums">
                    {c.count}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{c.title}</span>
                    <span className="text-mute block truncate text-xs">{GOAL_LABEL[c.goal]}</span>
                    <span
                      aria-hidden
                      className="bg-soft mt-1.5 block h-1.5 overflow-hidden rounded-full"
                    >
                      <span
                        className="bg-ink block h-full rounded-full"
                        style={{ width: `${Math.max(4, (c.count / max) * 100)}%` }}
                      />
                    </span>
                  </span>
                  <span className="border-line shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold">
                    Run
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-mute text-sm">No campaign has anyone in it right now.</p>
        )}
      </section>
    </div>
  );
}
