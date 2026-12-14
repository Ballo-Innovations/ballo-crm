"use client";

import { ArrowRight } from "lucide-react";

import type { LabelGroups } from "@/modules/industry/types";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import type { AccountRow } from "@/modules/accounts/types";

import { LifecycleStatus } from "./lifecycle-status";

/** Engagement at or above this shows the ring in lime. */
const HIGH_ENGAGEMENT = 75;

/** The card's suggested next step: the top recommendation, else a nudge from the account's state. */
function nextStep(r: AccountRow): string | null {
  if (r.nextBest) return `Offer ${r.nextBest}`;
  if (r.lifecycle === "AT_RISK") return "Check in: this account is at risk";
  if (r.lifecycle === "CHURNED") return "Plan a win-back";
  if (r.engagementScore === 0) return "Re-engage: no recent contact";
  return null;
}

function Ring({ value }: { value: number }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <span
      role="img"
      aria-label={`Engagement ${v} of 100`}
      className="grid size-12 shrink-0 place-items-center rounded-full"
      style={{
        background: `conic-gradient(var(${v >= HIGH_ENGAGEMENT ? "--signal" : "--ink"}) ${v}%, var(--soft) 0)`,
      }}
    >
      <span className="bg-card grid size-[38px] place-items-center rounded-full text-xs font-bold tabular-nums">
        {v}
      </span>
    </span>
  );
}

/**
 * The accounts as health cards (C2 design): engagement ring, ARR, the next step and the
 * lifecycle. A click opens the account; the checkbox (on hover, focus or once ticked) selects it.
 */
export function AccountCards({
  rows,
  labels,
  openId,
  onOpen,
  selected,
  onToggle,
}: {
  rows: AccountRow[];
  labels: LabelGroups;
  openId: string | null;
  onOpen: (id: string) => void;
  selected: Set<string>;
  onToggle: (id: string) => void;
}) {
  const fmt = useFormat();
  return (
    <ul aria-label="Accounts" className="grid grid-cols-[repeat(auto-fill,minmax(270px,1fr))] gap-3.5">
      {rows.map((r) => {
        const sel = selected.has(r.id);
        const step = nextStep(r);
        return (
          <li
            key={r.id}
            className={cn(
              "group border-line bg-card relative flex flex-col gap-3.5 rounded-[22px] border p-5 transition-[border-color,box-shadow] duration-200 hover:shadow-[0_10px_24px_rgb(0_0_0/0.06)]",
              r.lifecycle === "AT_RISK" && "border-danger/45",
              sel && "border-ink bg-signal/20",
              openId === r.id && "outline-ink outline-2 -outline-offset-2",
            )}
          >
            <span
              className={cn(
                // Touch screens have no hover, so the checkbox always shows there.
                "absolute top-4 right-4 z-10 flex opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100",
                sel && "opacity-100",
              )}
            >
              <KitCheckbox
                checked={sel}
                onChange={() => onToggle(r.id)}
                label={`Select ${r.name}`}
              />
            </span>
            <div className="flex items-start justify-between pr-7">
              <EntityAvatar name={r.name} size={56} />
              <Ring value={r.engagementScore} />
            </div>
            <div className="min-w-0">
              <button
                type="button"
                onClick={() => onOpen(r.id)}
                aria-expanded={openId === r.id}
                className="focus-visible:after:outline-ink block max-w-full truncate text-left text-base font-semibold after:absolute after:inset-0 after:rounded-[22px] after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2"
              >
                {r.name}
              </button>
              <span className="text-mute block truncate text-xs">
                {[r.sectorName, r.city, labels.tier[r.tier]].filter(Boolean).join(" · ")}
              </span>
            </div>
            <div>
              <b className="block text-2xl font-bold tabular-nums" title={fmt.money(r.arr)}>
                {fmt.moneyCompact(r.arr)}
              </b>
              <span className="text-mute text-[12.5px] tabular-nums">
                ARR · {fmt.moneyCompact(r.pipeline)} pipeline
              </span>
            </div>
            {step && (
              <div className="bg-main flex items-center gap-2.5 rounded-[14px] px-3 py-2.5 text-[13px] font-medium">
                <span className="bg-ink text-shell grid size-[22px] shrink-0 place-items-center rounded-full">
                  <ArrowRight aria-hidden className="size-3" />
                </span>
                <span className="truncate">{step}</span>
              </div>
            )}
            <div className="mt-auto flex items-center justify-between text-[13px]">
              <LifecycleStatus lifecycle={r.lifecycle} label={labels.lifecycle[r.lifecycle]} />
              <span className="text-mute truncate pl-3">{r.owner}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
