import type { Role } from "@/lib/auth-session";
import { can } from "@/lib/rbac";
import { primaryNav, type NavItem, type NavTab } from "@/lib/site";

/**
 * Which menu item and tab a URL belongs to. A menu item holds related pages as tabs (Dashboard:
 * Executive, Sales, Forecast, Insights); each tab keeps its own URL, so the match is on the
 * path and, for a tab whose href carries a query (Key accounts: `/accounts?tab=abm`), on that
 * query too. The most specific match wins, so `/dashboard/sales` is Sales, not Executive, and
 * `/forecast/vsi/mining` is still the Forecast tab.
 */
export function matchTab(
  pathname: string,
  search: URLSearchParams,
  nav: NavItem[] = primaryNav,
): { item: NavItem; tab: NavTab | null } | null {
  let best: { item: NavItem; tab: NavTab | null; score: number } | null = null;
  for (const item of nav) {
    const tabs = item.tabs ?? [{ title: item.title, href: item.href }];
    for (const tab of tabs) {
      const [path, query] = tab.href.split("?");
      if (pathname !== path && !pathname.startsWith(path + "/")) continue;
      const wanted = new URLSearchParams(query ?? "");
      if ([...wanted].some(([k, v]) => search.get(k) !== v)) continue;
      const score = path.length * 10 + [...wanted].length;
      if (!best || score > best.score) best = { item, tab: item.tabs ? tab : null, score };
    }
  }
  return best && { item: best.item, tab: best.tab };
}

/** The tabs of a menu item this role may open. */
export function tabsFor(item: NavItem, role: Role): NavTab[] {
  return (item.tabs ?? []).filter((t) => !t.capability || can({ role }, t.capability));
}
