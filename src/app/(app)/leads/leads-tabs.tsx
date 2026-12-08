"use client";

import Link from "next/link";

import { useWord } from "@/components/industry/industry-provider";
import { useRole } from "@/components/shell/role-context";
import { can } from "@/lib/rbac";
import { cn } from "@/lib/utils";

export type LeadsView = "all" | "suggested" | "rejected" | "capture" | "duplicates";

/**
 * The leads page's lists (E13-08): the leads being worked, the suggestions waiting for review
 * (with how many), the ones turned down, Lead capture (forms and QR codes, imports, the AI
 * prospector) and, for admins, Duplicates (moved from Settings). Named in the organisation's
 * words (E20-04).
 */
export function LeadsTabs({
  view,
  suggested,
}: {
  view: LeadsView;
  /** Suggestions waiting for this user; null when the count did not load. */
  suggested: number | null;
}) {
  const w = useWord();
  const role = useRole();
  const many = w("lead", { plural: true, lower: true });
  const tabs = [
    { key: "all", label: `All ${many}`, href: "/leads" },
    {
      key: "suggested",
      label: suggested === null ? "Suggested" : `Suggested (${suggested})`,
      href: "/leads?view=suggested",
    },
    { key: "rejected", label: "Rejected", href: "/leads?view=rejected" },
    { key: "capture", label: `${w("lead")} capture`, href: "/leads?view=capture" },
    ...(can({ role }, "admin.manage")
      ? [{ key: "duplicates", label: "Duplicates", href: "/leads?view=duplicates" }]
      : []),
  ];
  return (
    <nav aria-label={`${w("lead")} lists`} className="flex shrink-0 gap-1.5 overflow-x-auto">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={view === t.key ? "page" : undefined}
          data-testid={t.key === "suggested" ? "suggested-tab" : undefined}
          className={cn(
            "rounded-full px-4 py-2 text-sm font-semibold whitespace-nowrap transition-colors",
            view === t.key ? "bg-ink text-shell" : "bg-card hover:bg-soft",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
