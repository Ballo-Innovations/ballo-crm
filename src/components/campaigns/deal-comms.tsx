"use client";

import { useVocabulary } from "@/components/industry/industry-provider";
import { useEffect, useState } from "react";
import Link from "next/link";
import { MessageCircle } from "lucide-react";

import { dealCommsAction } from "@/modules/campaigns/actions";
import type { DealComms } from "@/modules/campaigns/queries";

/**
 * On a deal: who on the buying committee has not heard from us in 30 days (one tap to message
 * them) and messages worth sending now, from what has happened on the deal. Loads after the
 * drawer opens; shows nothing when there is nothing to say.
 */
export function DealCommsPanel({ dealId }: { dealId: string }) {
  const COMMITTEE_ROLE_LABEL = useVocabulary().labels.committeeRole;
  const [data, setData] = useState<DealComms | null>(null);
  useEffect(() => {
    let live = true;
    dealCommsAction(dealId).then((r) => {
      if (live && r.ok) setData(r.data);
    });
    return () => {
      live = false;
    };
  }, [dealId]);
  if (!data || (data.prompts.length === 0 && data.coverage.missing.length === 0)) return null;
  const { coverage } = data;
  return (
    <section
      aria-labelledby="deal-comms-h"
      className="flex flex-col gap-2"
      data-testid="deal-comms"
    >
      <h3 id="deal-comms-h" className="text-[15px] font-semibold">
        Communication
      </h3>
      {coverage.total > 0 && (
        <p className="text-sm">
          {coverage.reached === coverage.total
            ? `Everyone on the committee heard from you in the last 30 days.`
            : `You have reached ${coverage.reached} of ${coverage.total} people on the committee in 30 days.`}
        </p>
      )}
      {coverage.missing.length > 0 && (
        <ul className="flex flex-col gap-1">
          {coverage.missing.map((m) => (
            <li key={m.contactId}>
              <Link
                href={`/messages?c=${m.contactId}`}
                className="bg-soft hover:bg-line flex items-center justify-between gap-2 rounded-2xl px-3 py-2 text-sm"
              >
                <span className="min-w-0 truncate">
                  {m.name}{" "}
                  <span className="text-mute text-xs">
                    {COMMITTEE_ROLE_LABEL[m.role as keyof typeof COMMITTEE_ROLE_LABEL] ?? m.role}
                  </span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold">
                  <MessageCircle aria-hidden className="size-3.5" />
                  Message
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data.prompts.length > 0 && (
        <ul className="flex flex-col gap-1">
          {data.prompts.map((p) => (
            <li key={p.text}>
              <Link
                href={p.href}
                className="border-line hover:bg-soft block rounded-2xl border px-3 py-2 text-sm"
              >
                {p.text}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
