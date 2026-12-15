import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { cn } from "@/lib/utils";

import { GROUPS } from "./settings-groups";
import { SettingsContent } from "./settings-content";
import { SettingsPagePicker } from "./settings-page-picker";


export const metadata: Metadata = { title: "Settings" };


const TABS = GROUPS.flatMap((g) => g.tabs);

/** Settings holds one-time admin setup; these moved beside the work they serve (2026-12-08). */
const MOVED: Record<string, string> = {
  forms: "/leads?view=capture&section=forms",
  duplicates: "/leads?view=duplicates",
  contracts: "/contracts/templates",
  products: "/products?view=catalogue",
  dashboard: "/dashboard?edit=figures",
  templates: "/templates",
  automations: "/automations",
};
const tabHref = (key: string) => (key === "users" ? "/settings" : `/settings?tab=${key}`);

/** Settings holds users, the audit log and API keys: admins only (security doc, TC-02). */
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user || !can(user, "admin.manage")) forbidden();
  const raw = await searchParams;
  // Pages that moved out of Settings to where they are used: old links land there.
  const moved = typeof raw.tab === "string" ? MOVED[raw.tab] : undefined;
  if (moved) redirect(moved);
  const tab = TABS.find((t) => t.key === raw.tab)?.key ?? "users";
  const group = GROUPS.find((g) => g.tabs.some((t) => t.key === tab)) ?? GROUPS[0];

  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">Settings</h1>
      <nav aria-label="Settings groups" className="flex shrink-0 gap-1.5 overflow-x-auto">
        {GROUPS.map((g) => (
          <Link
            key={g.key}
            href={tabHref(g.tabs[0].key)}
            aria-current={g.key === group.key ? "true" : undefined}
            className={cn(
              "rounded-full px-4 py-2 text-sm font-semibold whitespace-nowrap transition-colors",
              g.key === group.key ? "bg-ink text-shell" : "bg-card hover:bg-soft",
            )}
          >
            {g.label}
          </Link>
        ))}
      </nav>
      <div className="sm:bg-card sm:rounded-card shrink-0 overflow-hidden">
        <nav
          aria-label={`${group.label} pages`}
          className="hidden gap-6 overflow-x-auto px-6 sm:flex"
        >
          {group.tabs.map((t) => (
            <Link
              key={t.key}
              href={tabHref(t.key)}
              aria-current={tab === t.key ? "page" : undefined}
              className={cn(
                "border-b-2 pt-4 pb-3.5 text-[15px] whitespace-nowrap transition-colors",
                tab === t.key
                  ? "border-ink text-ink font-semibold"
                  : "text-mute hover:text-ink border-transparent",
              )}
            >
              {t.label}
            </Link>
          ))}
        </nav>
        <div className="sm:hidden">
          <SettingsPagePicker
            label={`${group.label} pages`}
            value={tab}
            options={group.tabs.map((t) => ({
              value: t.key,
              label: t.label,
              href: tabHref(t.key),
            }))}
          />
        </div>
      </div>
      <Suspense>
        <SettingsContent user={user} tab={tab} raw={raw} />
      </Suspense>
    </>
  );
}
