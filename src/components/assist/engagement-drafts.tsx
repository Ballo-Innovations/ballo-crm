"use client";

// "From your messages" on the Log engagement form: meetings, demos, events and tours that
// inbound messages mention and nobody has logged yet. Log opens the filled form to check.

import { useEffect, useState } from "react";

import { useFormat } from "@/components/shared/organisation-locale";
import { ENGAGEMENT_TYPE_LABEL } from "@/modules/engagement/types";
import { engagementDraftsAction } from "@/modules/assist/actions";
import type { EngagementDraft } from "@/modules/assist/drafts";
import type { EngagementType } from "@prisma/client";

type State = { status: "loading" } | { status: "error" } | { status: "ready"; drafts: EngagementDraft[] };

export function EngagementDrafts({ onPick }: { onPick: (values: Record<string, string>) => void }) {
  const fmt = useFormat();
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setState({ status: "loading" });
    engagementDraftsAction()
      .then((res) => {
        if (live) setState(res.ok ? { status: "ready", drafts: res.data } : { status: "error" });
      })
      .catch(() => live && setState({ status: "error" }));
    return () => {
      live = false;
    };
  }, [attempt]);

  if (state.status === "loading") {
    return (
      <div className="flex flex-col gap-2" aria-busy="true" aria-label="Looking through your messages">
        {[0, 1, 2].map((i) => (
          <div key={i} className="bg-soft h-16 animate-pulse rounded-2xl" />
        ))}
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div className="bg-soft flex items-center justify-between gap-3 rounded-2xl px-3.5 py-3 text-[13px]">
        <span>Couldn&apos;t look through your messages.</span>
        <button type="button" onClick={() => setAttempt((a) => a + 1)} className="font-semibold underline">
          Try again
        </button>
      </div>
    );
  }
  if (state.drafts.length === 0) {
    return (
      <p className="bg-soft text-mute rounded-2xl px-3.5 py-3 text-[13px]">
        Nothing to log from the last two weeks of emails, SMS and WhatsApp. When a customer mentions
        a meeting, demo, event or tour, it shows up here.
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-2" aria-label="Engagements found in your messages">
      {state.drafts.map((d) => (
        <li
          key={d.id}
          className="border-bar2 flex items-start justify-between gap-3 rounded-2xl border border-dashed px-3.5 py-3"
        >
          <div className="min-w-0 text-[13px]">
            <p className="font-semibold">
              <span aria-hidden>✦ </span>
              {ENGAGEMENT_TYPE_LABEL[d.values.type as EngagementType] ?? "Engagement"} · {d.accountName}
            </p>
            <p className="text-mute truncate">
              {d.from ? `${d.from}, ` : ""}
              {ENGAGEMENT_TYPE_LABEL[d.channel]} {fmt.relative(new Date(d.at))}: {d.snippet}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onPick(d.values)}
            className="ring-line hover:ring-ink shrink-0 rounded-full px-3 py-1.5 text-[13px] font-semibold ring-1"
          >
            Log
          </button>
        </li>
      ))}
    </ul>
  );
}
