import Link from "next/link";
import { Sparkles } from "lucide-react";

import type { SessionUser } from "@/lib/auth";
import { getProspectorStatus } from "@/modules/leadgen/queries";

import { ProspectorRun } from "./prospector-run";
import { blockedText, lastSearchText } from "./prospector-section";

/**
 * The top of Suggested: Brutus's prospector in a line, with "Search now" for admins and managers.
 * Renders nothing if the status does not load, so the queue below still works.
 */
export async function ProspectorStrip({ user }: { user: SessionUser }) {
  const s = await getProspectorStatus(user).catch(() => null);
  if (!s) return null;
  const runs = user.role === "ADMIN" || user.role === "MANAGER";
  return (
    <section
      aria-label="AI prospector"
      className="bg-soft flex flex-wrap items-center gap-x-4 gap-y-3 rounded-3xl px-4 py-3.5"
    >
      <span className="bg-signal text-signal-fg grid size-10 shrink-0 place-items-center rounded-full">
        <Sparkles className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Brutus looks for leads for you</p>
        <p className="text-mute text-sm">
          {s.schedule} · {await lastSearchText(user, s)} ·{" "}
          <Link
            href="/leads?view=capture&section=prospector"
            className="text-ink font-semibold underline"
          >
            What Brutus looks for
          </Link>
        </p>
      </div>
      {runs && <ProspectorRun blocked={blockedText(s)} variant="primary" onSuggested />}
    </section>
  );
}
