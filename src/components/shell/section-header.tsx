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
 * A menu item's tabs and the page's own controls on one row. The page's name is in the top bar
 * (AppShell), where the search bar used to be. Tabs come from the menu item (Dashboard:
 * Executive, Sales, Forecast, Insights) and the current one from the URL; a page may pass its
 * own tabs (Leads) or "none" when it puts `SectionTabs` on its own toolbar row (Pipeline).
 */
export function SectionHeader({
  actions,
  tabs: placeTabs = "below",
}: {
  actions?: React.ReactNode;
  tabs?: "below" | "none" | React.ReactNode;
}) {
  const pathname = usePathname();
  const search = useSearchParams();
  const role = useRole();
  const industry = useIndustry();
  // E20-04: the tabs in the organisation's words, without switched-off features.
  const nav = localiseNav(
    primaryNav,
    industry.vocabulary,
    industry.disabledFeatures,
    industry.recordTypes,
  );
  const match = matchTab(pathname, search, nav);
  if (!match) return null;
  const tabs = tabsFor(match.item, role);
  const ownTabs = placeTabs !== "below" && placeTabs !== "none" ? placeTabs : null;
  const menuTabs = placeTabs === "below" && tabs.length > 1;
  if (!ownTabs && !menuTabs && !actions) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      {ownTabs ??
        (menuTabs && <TabNav title={match.item.title} tabs={tabs} current={match.tab?.href} />)}
      {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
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
