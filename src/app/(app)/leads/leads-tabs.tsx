import Link from "next/link";

import { cn } from "@/lib/utils";

/**
 * The leads page's lists (E13-08): the leads being worked, the suggestions waiting for review
 * (with how many), the ones turned down, and Lead capture: forms and QR codes, imports and the
 * AI prospector.
 */
export function LeadsTabs({
  view,
  suggested,
}: {
  view: "all" | "suggested" | "rejected" | "capture";
  /** Suggestions waiting for this user; null when the count did not load. */
  suggested: number | null;
}) {
  const tabs = [
    { key: "all", label: "All leads", href: "/leads" },
    {
      key: "suggested",
      label: suggested === null ? "Suggested" : `Suggested (${suggested})`,
      href: "/leads?view=suggested",
    },
    { key: "rejected", label: "Rejected", href: "/leads?view=rejected" },
    { key: "capture", label: "Lead capture", href: "/leads?view=capture" },
  ] as const;
  return (
    <nav aria-label="Lead lists" className="flex shrink-0 gap-1.5 overflow-x-auto">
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
