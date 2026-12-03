import Link from "next/link";

import { cn } from "@/lib/utils";

const TABS = [
  { key: "all", label: "All accounts", href: "/accounts" },
  { key: "abm", label: "Key accounts", href: "/accounts?tab=abm" },
] as const;

/** All accounts | ABM (E3-03). Only rendered for the roles that may open the ABM tab. */
export function AccountsTabs({ current }: { current: (typeof TABS)[number]["key"] }) {
  return (
    <nav aria-label="Account views" className="flex gap-1.5">
      {TABS.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={current === t.key ? "page" : undefined}
          className={cn(
            "flex h-9 items-center rounded-full px-4 text-sm font-semibold transition-colors",
            current === t.key ? "bg-ink text-shell" : "bg-soft hover:bg-line",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
