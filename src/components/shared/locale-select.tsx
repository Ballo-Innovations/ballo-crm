"use client";

import { useId } from "react";
import { Info } from "lucide-react";

import { cn } from "@/lib/utils";
import type { LocaleOption } from "@/modules/organisations/types";

/**
 * A labelled pill select for a currency or a time zone (E12-16), in the kit's form style. The
 * options come from the server, so every browser lists the same ones.
 */
export function LocaleSelect({
  label,
  name,
  value,
  options,
  onChange,
  error,
  disabled,
}: {
  label: string;
  name: string;
  value: string;
  options: readonly LocaleOption[];
  onChange: (value: string) => void;
  error?: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex min-w-0 flex-col gap-1.5">
      <span className="text-[13px] font-semibold">{label}</span>
      <select
        id={id}
        name={name}
        value={value}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          "bg-soft focus:border-ink focus:bg-card h-[50px] w-full min-w-0 rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none disabled:opacity-50",
          error && "border-danger focus:border-danger",
        )}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {error && (
        <span id={`${id}-error`} className="text-danger flex items-start gap-1 pl-[18px] text-xs">
          <Info className="mt-px size-3.5 shrink-0" aria-hidden />
          {error}
        </span>
      )}
    </label>
  );
}
