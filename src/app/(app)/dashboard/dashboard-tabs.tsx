import Link from "next/link";

import { cn } from "@/lib/utils";

/** Executive | Sales: the two dashboards. Roles without the executive one only see Sales. */
export function DashboardTabs({
  current,
  showExecutive,
}: {
  current: "executive" | "sales";
  showExecutive: boolean;
}) {
  const tabs = [
    ...(showExecutive ? [{ key: "executive", label: "Executive", href: "/dashboard" }] : []),
    { key: "sales", label: "Sales", href: "/dashboard/sales" },
  ];
  return (
    <nav aria-label="Dashboards" className="flex gap-1.5">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={current === t.key ? "page" : undefined}
          className={cn(
            "inline-flex h-9 items-center rounded-full px-4 text-sm font-semibold transition-colors",
            current === t.key ? "bg-ink text-shell" : "bg-card hover:bg-line",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
