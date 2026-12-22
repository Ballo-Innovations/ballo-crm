"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

import { useIndustry } from "@/components/industry/industry-provider";
import { primaryNav } from "@/lib/site";
import { cn } from "@/lib/utils";
import { localiseNav } from "@/modules/industry/nav";

import { useRole } from "./role-context";
import { matchTab, tabsFor } from "./section-tabs";

/**
 * A page's title and its menu item's tabs (Dashboard: Executive, Sales, Forecast, Insights).
 * The title is the menu item's name and the current tab comes from the URL, so every page of
 * the item renders the same header. `actions` sit on the title's row (Focus List, Renewals).
 */
export function SectionHeader({
  actions,
  tabs: placeTabs = "below",
}: {
  actions?: React.ReactNode;
  /** "none" when the page puts `SectionTabs` on its own toolbar row (Pipeline). */
  tabs?: "below" | "none";
}) {
  const pathname = usePathname();
  const search = useSearchParams();
  const role = useRole();
  const industry = useIndustry();
  // E20-04: the title and tabs in the organisation's words, without switched-off features.
  const nav = localiseNav(
    primaryNav,
    industry.vocabulary,
    industry.disabledFeatures,
    industry.recordTypes,
  );
  const match = matchTab(pathname, search, nav);
  if (!match) return null;
  const tabs = tabsFor(match.item, role);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[26px] font-bold tracking-tight">{match.item.title}</h1>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {placeTabs === "below" && (
        <TabNav title={match.item.title} tabs={tabs} current={match.tab?.href} />
      )}
    </div>
  );
}

/** The menu item's tabs on their own, for a page that places them in its toolbar row. */
export function SectionTabs() {
  const pathname = usePathname();
  const search = useSearchParams();
  const role = useRole();
  const industry = useIndustry();
  const nav = localiseNav(
    primaryNav,
    industry.vocabulary,
    industry.disabledFeatures,
    industry.recordTypes,
  );
  const match = matchTab(pathname, search, nav);
  if (!match) return null;
  return (
    <TabNav title={match.item.title} tabs={tabsFor(match.item, role)} current={match.tab?.href} />
  );
}

function TabNav({
  title,
  tabs,
  current: currentHref,
}: {
  title: string;
  tabs: { title: string; href: string }[];
  current?: string;
}) {
  if (tabs.length < 2) return null;
  return (
    <nav
      aria-label={`${title} views`}
      className="-mx-1 flex shrink-0 gap-1.5 overflow-x-auto px-1 pb-1 lg:pb-0"
    >
      {tabs.map((t) => {
        const current = currentHref === t.href;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={current ? "page" : undefined}
            className={cn(
              "inline-flex h-9 shrink-0 items-center rounded-full px-4 text-sm font-semibold transition-colors",
              current ? "bg-ink text-shell" : "bg-card hover:bg-line",
            )}
          >
            {t.title}
          </Link>
        );
      })}
    </nav>
  );
}
