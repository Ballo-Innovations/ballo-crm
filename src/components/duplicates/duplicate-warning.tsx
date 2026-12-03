"use client";

import Link from "next/link";

import { AppButton } from "@/components/shared/app-button";
import { Pill } from "@/components/shared/pills";
import type { DuplicateMatch } from "@/modules/duplicates/queries";
import { RULE_LABEL } from "@/modules/duplicates/service";

/**
 * Shown instead of saving when a new lead or contact looks like one that exists (E18-04):
 * open the existing one, add the new details to it, or create the new one anyway.
 */
export function DuplicateWarning({
  kind,
  matches,
  busy,
  onFill,
  onCreateAnyway,
}: {
  kind: "lead" | "contact";
  matches: DuplicateMatch[];
  busy: boolean;
  onFill: (id: string) => void;
  onCreateAnyway: () => void;
}) {
  return (
    <div
      role="alert"
      className="border-ink mt-3 flex flex-col gap-2 rounded-[22px] border-[1.5px] p-3.5"
      data-duplicate-warning
    >
      <p className="text-sm font-semibold">
        This looks like {matches.length === 1 ? `a ${kind}` : `${kind}s`} you already have.
      </p>
      <ul className="flex flex-col gap-1.5">
        {matches.map((m) => (
          <li
            key={m.id}
            className="bg-soft flex flex-wrap items-center gap-2 rounded-2xl px-3 py-2 text-sm"
            data-duplicate-match={m.title}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{m.title}</span>
              <span className="text-mute block truncate text-xs">{m.subtitle}</span>
            </span>
            {m.rules.map((r) => (
              <Pill key={r}>{RULE_LABEL[r]}</Pill>
            ))}
            <span className="flex gap-1.5">
              <Link
                href={m.href}
                className="bg-card inline-flex h-8 items-center rounded-full px-3 text-xs font-semibold"
              >
                Open
              </Link>
              <AppButton size="sm" variant="secondary" disabled={busy} onClick={() => onFill(m.id)}>
                Add details to it
              </AppButton>
            </span>
          </li>
        ))}
      </ul>
      <div>
        <AppButton size="sm" variant="secondary" disabled={busy} onClick={onCreateAnyway}>
          Create anyway
        </AppButton>
      </div>
    </div>
  );
}
