"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Users } from "lucide-react";

import type { TeamOption } from "@/modules/teams/types";

/**
 * Team filter (E18-02) for lists, dashboards and the forecast: `?team=<id>` in the URL, so a
 * scoped view can be shared or reloaded. Shows nothing when the organisation has no teams.
 */
export function TeamPicker({
  teams,
  value,
  label = "Team",
}: {
  teams: TeamOption[];
  value: string | null;
  label?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  if (!teams.length) return null;
  return (
    <label className="bg-card hover:bg-line focus-within:ring-ink/30 inline-flex h-11 shrink-0 items-center gap-2 rounded-full pr-2 pl-4 text-sm font-semibold transition-colors focus-within:ring-2">
      <Users aria-hidden className="size-4" />
      <span className="sr-only">{label}</span>
      <select
        aria-label={label}
        value={value ?? ""}
        onChange={(e) => {
          const next = new URLSearchParams(params);
          if (e.target.value) next.set("team", e.target.value);
          else next.delete("team");
          // A page of results or an open record from the old scope may not be in the new one.
          next.delete("page");
          const qs = next.toString();
          router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
        }}
        className="h-full max-w-[200px] cursor-pointer truncate bg-transparent pr-1 outline-none"
      >
        <option value="">All teams</option>
        {teams.map((t) => (
          <option key={t.id} value={t.id}>
            {"  ".repeat(t.depth)}
            {t.name}
          </option>
        ))}
      </select>
    </label>
  );
}
