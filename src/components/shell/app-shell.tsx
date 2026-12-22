"use client";

import { BRUTUS_ASK } from "@/components/brutus/ask-event";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronLeft, LayoutDashboard, LogOut, Menu, Search, ShieldCheck, X } from "lucide-react";

import { signOutAction } from "@/app/login/actions";
import { OrganisationSwitcher } from "@/components/shell/organisation-switcher";
import { ReadOnlyBanner } from "@/components/shell/read-only-banner";
import { CompassMark } from "@/components/shared/compass-mark";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { BrutusIsland, BrutusOpener, BrutusFloatingButton } from "@/components/brutus/brutus-dock";
import { CommandPalette } from "@/components/shell/command-palette";
import { NAV_ICONS } from "@/components/shell/nav-icons";
import { matchTab } from "@/components/shell/section-tabs";
import { useIndustry } from "@/components/industry/industry-provider";
import { OfflineAgent } from "@/components/offline/offline-agent";
import { forgetAll } from "@/components/offline/store";
import { localiseNav } from "@/modules/industry/nav";
import { word } from "@/modules/industry/service";
import { NotificationBell } from "@/components/shell/notification-bell";
import { QuickAdd } from "@/components/shell/quick-add";
import { TasksButton } from "@/components/shell/tasks-button";
import type { Role } from "@/lib/auth-session";
import { can, navFor } from "@/lib/rbac";
import { siteConfig } from "@/lib/site";
import { initials } from "@/lib/text";
import { cn } from "@/lib/utils";
import type { SetupChecklist } from "@/modules/onboarding/chat-service";

const COLLAPSE_KEY = "ballo:sidebar-collapsed";
/** D2: set once the admin closes the setup checklist, so it does not open by itself again. */
const SETUP_CLOSED_KEY = "ballo:setup-dock-closed";

const ROLE_LABEL: Record<Role, string> = {
  ADMIN: "Admin",
  MANAGER: "Sales manager",
  REP: "Sales rep",
  MARKETING: "Marketing",
  LEGAL: "Legal",
  READONLY: "Read only",
};

/** `platformAdmin`: Ballo staff, who also get the link to the platform console (E12-14). */
export type ShellUser = { name: string; role: Role; platformAdmin?: boolean };

/** The organisation the session is in, and the others this person can switch to (ADR-005). */
export type ShellOrganisation = {
  name: string;
  /** Days of trial left; null when the organisation is not on a trial. */
  trialDaysLeft: number | null;
  /**
   * Set when the organisation is read-only (E12-11, E12-10): why (the trial ended, or the paid
   * month ran out), the day that happened as shown to people, and whether this person is an
   * admin, who is offered the way to pay.
   */
  readOnly?: {
    reason: "TRIAL_ENDED" | "PAYMENT_OVERDUE";
    endedOn: string | null;
    admin: boolean;
  } | null;
  others: { id: string; name: string }[];
};

/**
 * App shell per docs/03-design/01-design-system.md "Layout":
 * white sidebar with pill nav (collapsible to an icon rail), one rounded grey content
 * panel that scrolls inside itself, and a top bar pinned inside the panel.
 * On phones the sidebar becomes a slide-in drawer with a scrim.
 */
/** True while a detail modal (DockedDrawer) is open; closed ones sit inside an inert wrapper. */
function openModal(): boolean {
  return [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].some(
    (d) => !d.closest("[inert]"),
  );
}

/** Pages that are not in the side menu but still carry a plain page name in the top bar. */
const TITLES_OUTSIDE_MENU: Record<string, string> = {
  "/reports": "Reports",
  "/automations": "Automations",
  "/records": "Records",
  "/kit": "Component kit",
};

function pageTitleOutsideMenu(pathname: string): string | null {
  const hit = Object.keys(TITLES_OUTSIDE_MENU).find(
    (path) => pathname === path || pathname.startsWith(path + "/"),
  );
  return hit ? TITLES_OUTSIDE_MENU[hit] : null;
}

export function AppShell({
  user,
  organisation,
  badges = {},
  setup = null,
  children,
}: {
  user: ShellUser;
  organisation: ShellOrganisation;
  /** Counts shown beside nav items, by href (Messages: conversations with an unread reply). */
  badges?: Partial<Record<string, number>>;
  /** D2: an admin's unfinished workspace setup, read from the saved setup chat; else null. */
  setup?: SetupChecklist | null;
  children: React.ReactNode;
}) {
  // E20-04, E20-06: the menu in the organisation's words, without its switched-off features.
  const industry = useIndustry();
  const nav = localiseNav(
    navFor(user.role),
    industry.vocabulary,
    industry.disabledFeatures,
    industry.recordTypes,
  );
  const pathname = usePathname();
  const activeItem = matchTab(pathname, new URLSearchParams(), nav)?.item;
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [brutusOpen, setBrutusOpen] = useState(false);
  const openBrutus = useCallback(() => setBrutusOpen(true), []);
  const openSearch = () => setSearchOpen(true);
  // The page's name sits where the search bar was; search is a button beside My tasks.
  const pageTitle = activeItem?.title ?? pageTitleOutsideMenu(pathname);
  const searchLabel = `Search ${word(industry.vocabulary, "account", { plural: true, lower: true })}, ${word(industry.vocabulary, "lead", { plural: true, lower: true })}, ${word(industry.vocabulary, "deal", { plural: true, lower: true })}`;

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(COLLAPSE_KEY) === "1");
    } catch {
      /* storage unavailable: keep the default */
    }
  }, []);

  useEffect(() => setMobileOpen(false), [pathname]);

  // D2: the checklist opens by itself until the admin closes it once.
  const unfinished = setup !== null;
  const closedKey = `${SETUP_CLOSED_KEY}:${organisation.name}`;
  useEffect(() => {
    if (!unfinished) return;
    try {
      if (localStorage.getItem(closedKey) !== "1") setBrutusOpen(true);
    } catch {
      setBrutusOpen(true);
    }
  }, [unfinished, closedKey]);
  const brutusOpenRef = useRef(brutusOpen);
  useEffect(() => {
    brutusOpenRef.current = brutusOpen;
  }, [brutusOpen]);
  const closeBrutus = useCallback(() => {
    setBrutusOpen(false);
    if (!unfinished) return;
    try {
      localStorage.setItem(closedKey, "1");
    } catch {
      /* storage unavailable: it opens again next visit */
    }
  }, [unfinished, closedKey]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMobileOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((o) => !o);
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        // Closing with the shortcut is remembered like the X and Escape.
        if (brutusOpenRef.current) closeBrutus();
        else setBrutusOpen(true);
      }
      // Escape closes an open record first; Brutus closes on the next one.
      if (e.key === "Escape" && !openModal()) closeBrutus();
    };
    window.addEventListener("keydown", onKey);
    const onAsk = () => setBrutusOpen(true);
    window.addEventListener(BRUTUS_ASK, onAsk);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(BRUTUS_ASK, onAsk);
    };
  }, [closeBrutus]);

  function toggleCollapsed() {
    setCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, c ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !c;
    });
  }

  return (
    <BrutusOpener.Provider value={openBrutus}>
      <div
        data-brutus={brutusOpen ? "open" : "closed"}
        className="group/shell bg-shell text-ink flex h-dvh overflow-hidden"
      >
        <a
          href="#main"
          className="bg-ink text-shell sr-only z-50 rounded-full px-4 py-2 focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
        >
          Skip to content
        </a>

        {/* scrim (phone only) */}
        <div
          aria-hidden
          onClick={() => setMobileOpen(false)}
          className={cn(
            "fixed inset-0 z-30 bg-black/30 transition-opacity duration-300 md:hidden",
            mobileOpen ? "opacity-100" : "pointer-events-none opacity-0",
          )}
        />

        <aside
          aria-label="Main navigation"
          className={cn(
            "bg-shell ease-ballo z-40 flex shrink-0 flex-col gap-1 overflow-hidden px-[18px] py-6 transition-[width,transform] duration-300",
            "fixed inset-y-0 left-0 w-[280px] md:static md:translate-x-0",
            mobileOpen ? "translate-x-0" : "-translate-x-full",
            collapsed ? "md:w-[84px]" : "md:w-[248px]",
          )}
        >
          <div
            className={cn(
              "mx-1 mb-8 flex items-center justify-between gap-2",
              collapsed && "md:mb-5 md:flex-col md:gap-3",
            )}
          >
            <Link
              href="/dashboard"
              className="flex items-center gap-2.5 text-2xl font-bold whitespace-nowrap"
            >
              <span className="grid size-9 shrink-0 place-items-center">
                <CompassMark />
              </span>
              <span className={cn(collapsed && "md:hidden")}>{siteConfig.name}</span>
            </Link>
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className={cn(
                "bg-soft hover:bg-line hidden size-8 shrink-0 place-items-center rounded-full transition-colors md:grid",
              )}
            >
              <ChevronLeft
                className={cn(
                  "size-4 transition-transform duration-300",
                  collapsed && "rotate-180",
                )}
              />
            </button>
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close menu"
              className="bg-soft grid size-9 place-items-center rounded-full md:hidden"
            >
              <X className="size-4" />
            </button>
          </div>

          <nav className="flex flex-col gap-1">
            {nav.map((item) => {
              const Icon = NAV_ICONS[item.href] ?? LayoutDashboard;
              // Its tabs' pages count too: Forecast is part of Dashboard, Leads of Pipeline.
              const active = activeItem?.href === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  title={collapsed ? item.title : undefined}
                  className={cn(
                    "flex items-center gap-3.5 rounded-full p-1.5 text-[15px] font-medium whitespace-nowrap transition-colors duration-150",
                    active ? "bg-signal text-signal-fg" : "hover:bg-soft",
                  )}
                >
                  <span
                    className={cn(
                      "grid size-9 shrink-0 place-items-center rounded-full",
                      active ? "bg-shell text-ink" : "bg-soft",
                    )}
                  >
                    <Icon className="size-[17px]" strokeWidth={2} />
                  </span>
                  <span className={cn(collapsed && "md:hidden")}>{item.title}</span>
                  {badges[item.href] ? (
                    <span
                      aria-label={`${badges[item.href]} unread`}
                      className={cn(
                        "mr-2 ml-auto grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-xs font-semibold tabular-nums",
                        active ? "bg-shell text-ink" : "bg-ink text-shell",
                        collapsed && "md:hidden",
                      )}
                    >
                      {(badges[item.href] ?? 0) > 99 ? "99+" : badges[item.href]}
                    </span>
                  ) : null}
                </Link>
              );
            })}
          </nav>

          {user.platformAdmin && (
            <Link
              href="/platform"
              title={collapsed ? "Platform console" : undefined}
              data-testid="platform-link"
              className="hover:bg-soft mt-3 flex items-center gap-3.5 rounded-full p-1.5 text-[15px] font-medium whitespace-nowrap transition-colors duration-150"
            >
              <span className="bg-soft grid size-9 shrink-0 place-items-center rounded-full">
                <ShieldCheck className="size-[17px]" strokeWidth={2} />
              </span>
              <span className={cn(collapsed && "md:hidden")}>Platform console</span>
            </Link>
          )}

          <OrganisationSwitcher organisation={organisation} collapsed={collapsed} />

          <div
            className={cn(
              "flex items-center gap-3 px-1.5 py-2.5",
              collapsed && "md:flex-col md:gap-2",
            )}
          >
            <span
              aria-hidden
              className="bg-soft grid size-9 shrink-0 place-items-center rounded-full text-xs font-bold"
            >
              {initials(user.name)}
            </span>
            <span className={cn("min-w-0 flex-1 leading-tight", collapsed && "md:hidden")}>
              <span className="block truncate text-sm font-semibold">{user.name}</span>
              <span className="text-mute block truncate text-xs">{ROLE_LABEL[user.role]}</span>
            </span>
            {/* E21-19: signing out forgets what this device kept for offline use. */}
            <form action={signOutAction} onSubmit={() => void forgetAll()}>
              <button
                type="submit"
                aria-label="Sign out"
                title="Sign out"
                className="hover:bg-soft grid size-9 shrink-0 place-items-center rounded-full transition-colors"
              >
                <LogOut className="size-4" />
              </button>
            </form>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 p-2 md:py-4 md:pr-4 md:pl-0">
          <div className="bg-main md:rounded-panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-3xl">
            <header className="flex items-center gap-2 px-3 pt-3 pb-1 md:gap-3 md:px-7 md:pt-5">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open menu"
                className="bg-card grid size-11 place-items-center rounded-full md:hidden"
              >
                <Menu className="size-[18px]" />
              </button>
              {pageTitle ? (
                <h1 className="min-w-0 flex-1 truncate text-xl font-bold tracking-tight md:text-[26px]">
                  {pageTitle}
                </h1>
              ) : (
                <span className="text-lg font-bold md:hidden">{siteConfig.name}</span>
              )}

              <div className="ml-auto flex shrink-0 items-center gap-1.5 md:gap-2">
                <QuickAdd role={user.role} />
                <button
                  type="button"
                  onClick={openSearch}
                  aria-label={searchLabel}
                  title={`${searchLabel} (⌘K)`}
                  data-testid="open-search"
                  className="bg-card hover:bg-line grid size-11 place-items-center rounded-full transition-colors"
                >
                  <Search className="size-[18px]" />
                </button>
                {can(user, "records.view") && <TasksButton />}
                {/* E21-19: keeps the offline copy fresh; shows only when something waits. */}
                <Suspense fallback={null}>
                  <OfflineAgent />
                </Suspense>
                <NotificationBell
                  insightsHref={
                    nav.some((item) => item.href === "/intelligence") ? "/intelligence" : null
                  }
                />
                {/* Phones: the theme switch is in search (⌘K), so the bar stays on one line. */}
                <div className="bg-card hidden size-11 place-items-center rounded-full md:grid">
                  <ThemeToggle />
                </div>
              </div>
            </header>

            {organisation.readOnly && (
              <ReadOnlyBanner name={organisation.name} {...organisation.readOnly} />
            )}

            <main
              id="main"
              tabIndex={-1}
              className="flex min-h-0 flex-1 flex-col gap-[22px] overflow-y-auto px-3 pt-4 pb-20 outline-none md:px-7 md:pt-[22px] md:pb-24"
            >
              {children}
            </main>
          </div>
          {/* scrim behind the Brutus sheet (phone only) */}
          <div
            aria-hidden
            onClick={closeBrutus}
            className={cn(
              // Above an open record (z-40), so Brutus can open over it.
              "fixed inset-0 z-[45] bg-black/30 transition-opacity duration-300 md:hidden",
              brutusOpen ? "opacity-100" : "pointer-events-none opacity-0",
            )}
          />
          {/* Brutus: docks as a column beside the panel (the board shrinks); a bottom sheet on phones. */}
          <div
            className={cn(
              "ease-ballo fixed inset-x-0 bottom-0 z-50 h-[88dvh] transition-[transform,width] duration-400",
              // Desktop: above a detail modal's scrim, so Brutus stays usable beside an open record.
              "md:relative md:z-50 md:h-auto md:shrink-0 md:overflow-hidden md:transition-[width]",
              brutusOpen
                ? "translate-y-0 md:w-[414px]"
                : "translate-y-[105%] md:w-0 md:translate-y-0",
            )}
          >
            <div className="h-full md:w-[400px] md:translate-x-[14px]">
              <BrutusIsland
                open={brutusOpen}
                onClose={closeBrutus}
                setup={setup}
                company={organisation.name}
              />
            </div>
          </div>
        </div>
        <BrutusFloatingButton
          open={brutusOpen}
          onOpen={() => setBrutusOpen(true)}
          setupUnfinished={unfinished}
        />
        <CommandPalette open={searchOpen} onOpenChange={setSearchOpen} nav={nav} role={user.role} />
      </div>
    </BrutusOpener.Provider>
  );
}
