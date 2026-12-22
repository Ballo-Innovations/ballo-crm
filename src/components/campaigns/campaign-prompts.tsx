import Link from "next/link";
import { cookies } from "next/headers";
import { Megaphone } from "lucide-react";

import { DismissiblePrompts } from "./dismissible-prompts";

import type { SessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { campaignCounts, todayContacts } from "@/modules/campaigns/queries";
import { GOAL_LABEL, type CampaignKey } from "@/modules/campaigns/service";

/**
 * Campaign prompts on a page (Leads, Forecast, Contracts, Accounts, the dashboard): the plays
 * that have people in them now, each opening New message on that campaign. Renders nothing for
 * a role that cannot send, when nobody is in them, or when the counts fail to load.
 */
export async function CampaignPrompts({
  user,
  keys,
  title = "Suggested campaigns",
}: {
  user: SessionUser;
  keys: readonly CampaignKey[];
  title?: string;
}) {
  if (!can(user, "engagement.log")) return null;
  const list = await campaignCounts(user, keys).catch(() => []);
  if (list.length === 0) return null;
  // Closed by the user: stays hidden until the suggestion changes (other plays or counts).
  const cookie = `ballo_prompts_${title.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
  const signature = list.map((s) => `${s.key}:${s.count}`).join(",");
  const jar = await cookies();
  if (decodeURIComponent(jar.get(cookie)?.value ?? "") === signature) return null;
  return (
    <DismissiblePrompts cookie={cookie} signature={signature} label={title}>
      <section
        aria-label={title}
        data-testid="campaign-prompts"
        className="bg-card rounded-card flex flex-col gap-2 p-4 pr-14 md:px-[26px] md:py-4 md:pr-16"
      >
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Megaphone aria-hidden className="size-4" />
          {title}
        </h2>
        <ul className="flex flex-wrap gap-2">
          {list.map((s) => (
            <li key={s.key}>
              <Link
                href={`/messages?campaign=${s.key}`}
                title={s.why}
                className="border-line hover:bg-soft inline-flex items-center gap-2 rounded-full border px-3.5 py-2 text-sm transition-colors"
              >
                <span className="font-bold tabular-nums">{s.count}</span>
                <span className="font-semibold">{s.title}</span>
                <span className="text-mute hidden text-xs sm:inline">{GOAL_LABEL[s.goal]}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </DismissiblePrompts>
  );
}

/** The dashboard's list of people to contact today, most urgent first. */
export async function TodayList({ user }: { user: SessionUser }) {
  if (!can(user, "engagement.log")) return null;
  const people = await todayContacts(user).catch(() => null);
  if (!people?.length) return null;
  return (
    <section
      aria-labelledby="today-h"
      className="bg-card rounded-card flex flex-col gap-2 p-4 md:p-[26px]"
    >
      <h2 id="today-h" className="text-lg font-semibold">
        People to contact today
      </h2>
      <p className="text-mute text-sm">
        Ranked by what is most urgent: renewals, deals closing, customers at risk, new leads.
      </p>
      <ol className="flex max-h-[560px] flex-col gap-1.5 overflow-y-auto overscroll-contain pr-1">
        {people.map((p) => (
          <li key={p.id}>
            <Link
              href={p.href}
              data-testid="today-person"
              className="bg-soft hover:bg-line flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 transition-colors"
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold">{p.name}</span>
                <span className="text-mute block truncate text-xs">{p.detail}</span>
              </span>
              <span className="text-mute shrink-0 text-right text-xs">{p.reason}</span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
