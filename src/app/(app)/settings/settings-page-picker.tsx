"use client";

import { ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";

type Option = { value: string; label: string; href: string };

/** On phones the group's page tabs become one dropdown; choosing a page opens it. */
export function SettingsPagePicker({
  label,
  value,
  options,
}: {
  label: string;
  value: string;
  options: Option[];
}) {
  const router = useRouter();
  return (
    <div className="relative">
      <select
        aria-label={label}
        value={value}
        onChange={(e) => {
          const next = options.find((o) => o.value === e.target.value);
          if (next) router.push(next.href);
        }}
        className="bg-card focus-visible:ring-ink h-[50px] w-full appearance-none rounded-full pr-12 pl-5 text-[15px] outline-none focus-visible:ring-2"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown
        aria-hidden
        className="text-ink pointer-events-none absolute top-1/2 right-5 size-[18px] -translate-y-1/2"
      />
    </div>
  );
}
