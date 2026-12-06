"use client";

import { useVocabulary } from "@/components/industry/industry-provider";
import { ArrowUpRight, X } from "lucide-react";
import Link from "next/link";

import { useStageConfig } from "@/components/pipeline/stage-settings";
import { SectorName } from "@/components/sectors/sectors-provider";
import { GradeBadge } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { stageName } from "@/modules/pipeline/service";
import type { AccountContext, ThreadContact } from "@/modules/messages/types";

/** The account beside the thread: who the contact is, the open deals and the latest engagement. */
export function AccountPanel({
  account,
  contact,
  onClose,
}: {
  account: AccountContext;
  contact: ThreadContact;
  /** Shown as ✕ when the panel is an overlay (below 1280px). */
  onClose?: () => void;
}) {
  const ENGAGEMENT_TYPE_LABEL = useVocabulary().labels.engagementType;
  const TIER_LABEL = useVocabulary().labels.tier;
  const stages = useStageConfig();
  const fmt = useFormat();
  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg leading-tight font-semibold">{account.name}</h2>
          <p className="text-mute mt-0.5 text-[13px]">
            <SectorName sector={account.sector} /> · {TIER_LABEL[account.tier]}
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close account details"
            className="bg-soft hover:bg-line grid size-9 shrink-0 place-items-center rounded-full transition-colors"
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13px]">
        <dt className="text-mute">Engagement</dt>
        <dd className="font-semibold tabular-nums">{account.engagementScore} / 100</dd>
        <dt className="text-mute">Contact</dt>
        <dd className="min-w-0">
          <span className="block truncate font-medium">{contact.name}</span>
          {contact.title && <span className="text-mute block truncate">{contact.title}</span>}
        </dd>
        <dt className="text-mute">Phone</dt>
        <dd className={contact.phone ? "tabular-nums" : "text-mute"}>
          {contact.phone ?? "Not on file"}
        </dd>
        <dt className="text-mute">Email</dt>
        <dd
          className={contact.email ? "min-w-0 truncate" : "text-mute"}
          title={contact.email ?? undefined}
        >
          {contact.email ?? "Not on file"}
        </dd>
      </dl>

      <section aria-labelledby="ctx-deals" className="flex flex-col gap-2">
        <h3 id="ctx-deals" className="text-mute text-xs font-semibold tracking-wide uppercase">
          Open deals
        </h3>
        {account.deals.length === 0 ? (
          <p className="text-mute text-[13px]">No open deals.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {account.deals.map((d) => (
              <li key={d.id}>
                <Link
                  href={`/pipeline?open=${d.id}`}
                  className="border-line hover:bg-soft flex flex-col gap-1.5 rounded-2xl border p-3 transition-colors"
                >
                  <span className="truncate text-[13px] font-semibold">{d.name}</span>
                  <span className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-mute">{stageName(stages, d.stage)}</span>
                    <span className="font-semibold tabular-nums">{fmt.moneyCompact(d.amount)}</span>
                    <GradeBadge grade={d.grade} score={d.score} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="ctx-recent" className="flex flex-col gap-2">
        <h3 id="ctx-recent" className="text-mute text-xs font-semibold tracking-wide uppercase">
          Latest engagement
        </h3>
        {account.recent.length === 0 ? (
          <p className="text-mute text-[13px]">Nothing logged yet.</p>
        ) : (
          <ul className="flex flex-col gap-2 text-[13px]">
            {account.recent.map((e) => (
              <li key={e.id} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0">
                  <span className="block truncate">{e.title}</span>
                  <span className="text-mute text-xs">{ENGAGEMENT_TYPE_LABEL[e.type]}</span>
                </span>
                <span className="text-mute shrink-0 text-xs">
                  {fmt.date(e.at, { year: false })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Link
        href={`/accounts?open=${account.id}`}
        className="border-ink hover:bg-soft inline-flex h-11 items-center justify-center gap-2 rounded-full border-[1.5px] px-5 text-sm font-semibold transition-colors"
      >
        Open account
        <ArrowUpRight className="size-4" />
      </Link>
    </div>
  );
}
