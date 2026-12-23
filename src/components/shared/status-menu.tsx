"use client";

import { ChevronDown } from "lucide-react";

import { ActionMenu } from "@/app/(app)/leads/lead-bits";

export interface StatusOption<K extends string> {
  key: K;
  label: string;
  count?: number;
}

/**
 * "Status: All 60" as one menu in a list's toolbar (the Leads toolbar, design option B for
 * Accounts and Contracts): each status with its count; the current one is ticked.
 */
export function StatusMenu<K extends string>({
  value,
  options,
  onChange,
  title = "Status",
}: {
  value: K;
  options: StatusOption<K>[];
  onChange: (key: K) => void;
  title?: string;
}) {
  const current = options.find((o) => o.key === value) ?? options[0];
  return (
    <ActionMenu
      title={title}
      align="start"
      items={options.map((o) => ({
        label: o.count === undefined ? o.label : `${o.label} (${o.count})`,
        checked: o.key === value,
        onSelect: () => o.key !== value && onChange(o.key),
      }))}
      trigger={
        <button
          type="button"
          data-testid="status-menu"
          aria-label={`${title}: ${current?.label ?? ""}${current?.count !== undefined ? `, ${current.count}` : ""}`}
          className="bg-soft hover:bg-line flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold whitespace-nowrap"
        >
          <span className="text-mute font-medium max-sm:hidden">{title}:</span>
          {current?.label}
          {current?.count !== undefined && (
            <span className="text-mute text-xs tabular-nums">{current.count}</span>
          )}
          <ChevronDown aria-hidden className="size-3.5" />
        </button>
      }
    />
  );
}
