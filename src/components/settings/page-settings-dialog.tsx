"use client";

import { useCallback } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowUpRight, Settings } from "lucide-react";

import { DockedDrawer } from "@/components/shared/docked-drawer";
import { cn } from "@/lib/utils";

import { PAGE_SETTINGS_PARAM, type PageSettingsTab } from "./page-settings-map";

/**
 * The page's settings (option S1, page-settings-options.html): a gear beside the page's own
 * actions opens the detail modal with only this page's settings as tabs, and a link to the rest.
 */
export function PageSettingsDialog({
  tabs,
  active,
  children,
}: {
  tabs: PageSettingsTab[];
  active: string | null;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const href = useCallback(
    (tab: string | null) => {
      const q = new URLSearchParams(params);
      for (const k of [PAGE_SETTINGS_PARAM, "pl", "ft"]) q.delete(k);
      if (tab) q.set(PAGE_SETTINGS_PARAM, tab);
      const qs = q.toString();
      return qs ? `${pathname}?${qs}` : pathname;
    },
    [params, pathname],
  );
  const close = useCallback(() => router.replace(href(null), { scroll: false }), [href, router]);
  const pageName = pathname.split("/")[1] ?? "";
  const title = `${pageName.charAt(0).toUpperCase()}${pageName.slice(1)} settings`;

  return (
    <>
      <Link
        href={href(tabs[0].key)}
        scroll={false}
        aria-label={title}
        title={title}
        className="bg-card hover:bg-line grid size-11 shrink-0 place-items-center rounded-full transition-colors"
      >
        <Settings aria-hidden className="size-[18px]" />
      </Link>
      <DockedDrawer
        open={!!active}
        onClose={close}
        title={title}
        record={false}
        tabs={
          tabs.length > 1 ? (
            <nav aria-label={title} className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
              {tabs.map((t) => (
                <Link
                  key={t.key}
                  href={href(t.key)}
                  scroll={false}
                  replace
                  aria-current={active === t.key ? "page" : undefined}
                  className={cn(
                    "inline-flex h-9 shrink-0 items-center rounded-full px-4 text-sm font-semibold whitespace-nowrap transition-colors",
                    active === t.key ? "bg-ink text-shell" : "bg-soft hover:bg-line",
                  )}
                >
                  {t.label}
                </Link>
              ))}
            </nav>
          ) : undefined
        }
        footer={
          <Link
            href={active ? `/settings?tab=${active}` : "/settings"}
            className="text-mute hover:text-ink ml-auto inline-flex items-center gap-1 text-sm font-semibold underline-offset-4 hover:underline"
          >
            All settings
            <ArrowUpRight aria-hidden className="size-4" />
          </Link>
        }
      >
        {children}
      </DockedDrawer>
    </>
  );
}
