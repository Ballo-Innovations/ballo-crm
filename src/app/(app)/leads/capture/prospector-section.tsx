import Link from "next/link";
import { Pencil } from "lucide-react";

import type { SessionUser } from "@/lib/auth";
import { formatterFor } from "@/lib/organisation";
import { can } from "@/lib/rbac";
import { getProspectorStatus, type ProspectorStatus } from "@/modules/leadgen/queries";

import { ProspectorRun } from "./prospector-run";

/** Why "Search now" cannot run, in words. Null when it can. */
export function blockedText(s: ProspectorStatus): string | null {
  if (!s.blocked) return null;
  return s.blocked === "NEEDS_UPGRADE"
    ? "Your plan doesn't include the AI prospector. Move to Growth to use it."
    : "The AI prospector isn't available here yet.";
}

/** The last search in a line: "Last search 2 hours ago, found 3". */
export async function lastSearchText(user: SessionUser, s: ProspectorStatus) {
  if (!s.lastRunAt) return "No search yet";
  const fmt = await formatterFor(user.organisationId);
  return `Last search ${fmt.relative(s.lastRunAt)}${s.lastFound === null ? "" : `, found ${s.lastFound}`}`;
}

/**
 * Lead capture, AI prospector (E13-33): what Brutus searches for, taken from the lead profile,
 * how often, the last search, and "Search now". What it finds waits in Suggested.
 */
export async function ProspectorSection({ user }: { user: SessionUser }) {
  const s = await getProspectorStatus(user).catch(() => null);
  if (!s)
    return (
      <p role="alert" className="bg-card rounded-card p-6 text-sm">
        The AI prospector didn&apos;t load. Reload the page to try again.
      </p>
    );
  const runs = can(user, "admin.manage") || user.role === "MANAGER";
  const p = s.profileSummary;
  const rows: [string, string[]][] = [
    ["Sectors", p.sectors],
    ["Where", p.places],
    ["Company size", p.sizes.map((x) => `${x} staff`)],
    ["Who buys", p.buyerRoles],
    ["Signals", p.signals],
    ["Search phrases", p.searchPhrases],
  ];
  return (
    <section className="bg-card rounded-card flex flex-col gap-5 p-4 md:p-[26px]">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-[70ch]">
          <h2 className="text-lg font-semibold">AI prospector</h2>
          <p className="text-mute mt-1 text-sm">
            Brutus searches the web, news and tenders for companies that fit your lead profile, then
            finds the people to contact. Nothing becomes a lead until you accept it in Suggested.
          </p>
          <p className="mt-2 text-sm font-semibold">
            {s.schedule} · {await lastSearchText(user, s)}
          </p>
        </div>
        {runs && <ProspectorRun blocked={blockedText(s)} />}
      </div>
      {!s.profileReady && (
        <p className="bg-soft rounded-2xl px-4 py-3 text-sm">
          Your lead profile has no sectors or search phrases yet, so Brutus searches broadly. Add
          them for results that fit better.
        </p>
      )}
      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <h3 className="text-mute text-sm font-semibold">What Brutus looks for</h3>
          <Link
            href="/settings?tab=lead-profile"
            className="inline-flex items-center gap-1 text-sm font-semibold underline"
          >
            <Pencil className="size-3.5" /> Edit lead profile
          </Link>
        </div>
        <dl className="divide-line flex flex-col divide-y">
          {rows.map(([k, v]) => (
            <div key={k} className="flex flex-wrap gap-x-6 gap-y-1 py-3 text-sm">
              <dt className="text-mute w-36 shrink-0">{k}</dt>
              <dd className="min-w-0 flex-1">{v.length ? v.join(", ") : "Any"}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
