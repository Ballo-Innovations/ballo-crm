"use client";

import { useCallback } from "react";
import { usePathname, useSearchParams } from "next/navigation";

import { PAGE_SETTINGS_PARAM } from "./page-settings-map";

/**
 * A link to one settings page with its own parameters (?pl=, ?ft=). On /settings it is
 * /settings?tab=…; inside another page's settings dialog it stays on that page (?settings=…),
 * keeping the page's own filters.
 */
export function useSettingsHref() {
  const pathname = usePathname();
  const params = useSearchParams();
  return useCallback(
    (tab: string, extra: Record<string, string> = {}) => {
      if (pathname.startsWith("/settings")) {
        const q = new URLSearchParams({ tab, ...extra });
        return `/settings?${q}`;
      }
      const q = new URLSearchParams(params);
      for (const k of [PAGE_SETTINGS_PARAM, "pl", "ft", "source", "open"]) q.delete(k);
      q.set(PAGE_SETTINGS_PARAM, tab);
      for (const [k, v] of Object.entries(extra)) q.set(k, v);
      return `${pathname}?${q}`;
    },
    [pathname, params],
  );
}
