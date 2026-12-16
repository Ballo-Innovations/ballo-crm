"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Command } from "cmdk";
import {
  BarChart3,
  BookOpen,
  CornerDownLeft,
  FileText,
  ListChecks,
  MessageSquareQuote,
  Palette,
  Moon,
  Search,
  Sun,
  Swords,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { useTheme } from "next-themes";

import { useIndustry } from "@/components/industry/industry-provider";
import { pathEnabled, word } from "@/modules/industry/service";
import { createActionsFor } from "@/components/shell/create-actions";
import { NAV_ICONS } from "@/components/shell/nav-icons";
import { tabsFor } from "@/components/shell/section-tabs";
import { CREATE_ICONS } from "@/components/shell/quick-add";
import type { Role } from "@/lib/auth-session";
import { primaryNav, type NavItem } from "@/lib/site";
import { splitMatch } from "@/lib/text";
import { SEARCH_GROUPS, type SearchResult } from "@/modules/search/types";

/**
 * Command palette per docs/03-design/01-design-system.md "Command palette" (centred).
 * Record results come from `/api/v1/search` (E8-06): accounts, contacts, opportunities and
 * contracts the user may see, grouped above the actions.
 */
export type PaletteRecord = SearchResult & { meta?: string };

type PaletteAction = {
  id: string;
  title: string;
  icon: LucideIcon;
  hint?: string;
  keywords?: string[];
  run: () => void;
};

export function CommandPalette({
  open,
  onOpenChange,
  nav = primaryNav,
  role,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The modules this user may open (`navFor(role)`); defaults to all. */
  nav?: NavItem[];
  /** Create actions follow the role; without one the palette offers none. */
  role?: Role;
}) {
  const router = useRouter();
  const { vocabulary, disabledFeatures } = useIndustry();
  const { resolvedTheme, setTheme } = useTheme();
  const [query, setQuery] = useState("");
  const [records, setRecords] = useState<PaletteRecord[]>([]);
  const [searching, setSearching] = useState(false);

  // Debounced, permission-scoped record search; a newer query cancels the older request.
  useEffect(() => {
    const q = query.trim();
    if (!open || q.length < 2) {
      setRecords([]);
      setSearching(false);
      return;
    }
    const ctrl = new AbortController();
    setSearching(true);
    const t = setTimeout(() => {
      fetch(`/api/v1/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        .then((res) => (res.ok ? res.json() : { data: [] }))
        .then((body: { data: PaletteRecord[] }) => setRecords(body.data))
        .catch(() => undefined)
        .finally(() => {
          if (!ctrl.signal.aborted) setSearching(false);
        });
    }, 180);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [query, open]);

  function close() {
    onOpenChange(false);
    setQuery("");
  }

  const quick: PaletteAction[] = [
    ...(role ? createActionsFor(role, vocabulary) : []).map((a) => ({
      id: a.id,
      title: a.title,
      icon: CREATE_ICONS[a.id],
      keywords: a.keywords,
      run: () => router.push(a.href),
    })),
    {
      id: "theme",
      title: resolvedTheme === "dark" ? "Switch to light mode" : "Switch to dark mode",
      icon: resolvedTheme === "dark" ? Sun : Moon,
      keywords: ["theme", "dark", "light"],
      run: () => setTheme(resolvedTheme === "dark" ? "light" : "dark"),
    },
  ];
  // Every menu item, then the tabs inside them (Leads, Forecast, Contracts...) this role may open.
  const goTo: PaletteAction[] = nav.flatMap((item) => [
    {
      id: "go-" + item.href,
      title: "Go to " + item.title,
      icon: NAV_ICONS[item.href] ?? Search,
      keywords: [item.summary],
      run: () => router.push(item.href),
    },
    ...(role ? tabsFor(item, role) : (item.tabs ?? []))
      .filter((t) => t.href !== item.href)
      .map((t) => ({
        id: "go-" + t.href,
        title: `Go to ${t.title}`,
        icon: NAV_ICONS[t.href.split("?")[0]] ?? NAV_ICONS[item.href] ?? Search,
        keywords: [item.title],
        run: () => router.push(t.href),
      })),
  ]);
  // Follow-up pages off the main nav (E14): everyone has tasks; managers and admins the rest.
  const followUp = [
    {
      href: "/tasks",
      title: "My tasks",
      icon: ListChecks,
      keywords: ["tasks", "next steps", "overdue"],
    },
    {
      href: "/competitors",
      title: "Competitors",
      icon: Swords,
      keywords: ["battlecards", "rivals", "competition"],
    },
    {
      href: "/playbook",
      title: "Playbook",
      icon: MessageSquareQuote,
      keywords: ["objections", "answers", "discovery", "questions", "guides"],
    },
    {
      href: "/materials",
      title: "Proof material",
      icon: FileText,
      keywords: ["case studies", "datasheets", "presentations", "collateral", "library"],
    },
    {
      href: "/reports",
      title: "Reports",
      icon: BarChart3,
      keywords: ["report builder", "charts", "export", "csv", "saved reports"],
    },
    {
      href: "/products",
      title: `${word(vocabulary, "product")} sheets`,
      icon: BookOpen,
      keywords: ["products", "catalogue", "knowledge", "faq", "questions"],
    },
    ...(role === "ADMIN" || role === "MANAGER"
      ? [
          {
            href: "/automations",
            title: "Automations",
            icon: Workflow,
            keywords: ["rules", "workflow", "when"],
          },
          {
            href: "/templates",
            title: "Message templates",
            icon: FileText,
            keywords: ["templates", "sms", "email", "whatsapp", "email designer", "meta"],
          },
          {
            href: "/studio",
            title: "Content studio",
            icon: Palette,
            keywords: ["studio", "content plan", "brand kit", "brand"],
          },
        ]
      : []),
  ];
  for (const page of followUp) {
    // E20-06: nothing from a feature the organisation switched off.
    if (!pathEnabled(page.href, disabledFeatures)) continue;
    if (goTo.some((g) => g.id === "go-" + page.href)) continue;
    goTo.push({
      id: "go-" + page.href,
      title: "Go to " + page.title,
      icon: page.icon,
      keywords: page.keywords,
      run: () => router.push(page.href),
    });
  }

  return (
    <Command.Dialog
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(true) : close())}
      label="Search and commands"
      loop
      // cmdk renders its own root div inside the dialog content. It must join the flex column,
      // or it grows to fit every row and the list never becomes the scroll container (wheel and
      // trackpad do nothing; only the arrow keys move, through scrollIntoView).
      className="flex min-h-0 flex-1 flex-col"
      overlayClassName="fixed inset-0 z-50 bg-black/28 data-[state=open]:animate-in data-[state=open]:fade-in-0"
      contentClassName="bg-card text-ink fixed z-50 flex flex-col overflow-hidden shadow-[0_30px_80px_rgb(0_0_0/0.28)] inset-0 md:inset-auto md:top-[90px] md:left-1/2 md:w-[600px] md:max-w-[calc(100%-32px)] md:max-h-[470px] md:-translate-x-1/2 md:rounded-[26px] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98] data-[state=open]:duration-200"
    >
      <div className="border-line flex h-[58px] shrink-0 items-center gap-2.5 border-b px-[18px]">
        <Search className="text-mute size-[18px] shrink-0" />
        <Command.Input
          value={query}
          onValueChange={setQuery}
          placeholder="Search or type a command…"
          className="placeholder:text-mute min-w-0 flex-1 bg-transparent text-[17px] font-medium outline-none"
        />
        <button
          type="button"
          onClick={close}
          className="border-line text-mute rounded-md border px-1.5 py-px text-xs font-medium"
        >
          esc
        </button>
      </div>

      <Command.List className="min-h-0 flex-1 overflow-y-auto p-2">
        {searching && records.length === 0 && (
          <Command.Loading className="text-mute px-3 py-2 text-xs">Searching…</Command.Loading>
        )}
        {/* while searching the line above says so; saying it here too showed it twice */}
        {!searching && (
          <Command.Empty className="text-mute p-[30px] text-center text-sm">
            {`No results for “${query}”. Try a company, contact or action.`}
          </Command.Empty>
        )}

        {records.length > 0 &&
          SEARCH_GROUPS.map((group) => {
            const rows = records.filter((r) => r.group === group);
            if (!rows.length) return null;
            return (
              <Group key={group} heading={group}>
                {rows.map((r) => (
                  <Row
                    key={r.id}
                    value={r.id + " " + r.title}
                    keywords={[query, r.subtitle]}
                    query={query}
                    title={r.title}
                    subtitle={r.subtitle}
                    meta={r.meta}
                    lead={r.initials}
                    onSelect={() => {
                      close();
                      router.push(r.href);
                    }}
                  />
                ))}
              </Group>
            );
          })}

        <Group heading="Quick actions">
          {quick.map((a) => (
            <Row
              key={a.id}
              value={a.title}
              keywords={a.keywords}
              query={query}
              title={a.title}
              lead={<a.icon className="size-4" />}
              onSelect={() => {
                close();
                a.run();
              }}
            />
          ))}
        </Group>
        <Group heading="Go to">
          {goTo.map((a) => (
            <Row
              key={a.id}
              value={a.title}
              keywords={a.keywords}
              query={query}
              title={a.title}
              lead={<a.icon className="size-4" />}
              onSelect={() => {
                close();
                a.run();
              }}
            />
          ))}
        </Group>
      </Command.List>

      <div
        aria-hidden
        className="border-line text-mute hidden shrink-0 gap-4 border-t px-4 py-2.5 text-xs md:flex"
      >
        <span>↑↓ move</span>
        <span>↵ open</span>
        <span>esc close</span>
      </div>
    </Command.Dialog>
  );
}

function Group({ heading, children }: { heading: string; children: React.ReactNode }) {
  return (
    <Command.Group
      heading={heading}
      className="[&_[cmdk-group-heading]]:text-mute [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-[0.07em] [&_[cmdk-group-heading]]:uppercase"
    >
      {children}
    </Command.Group>
  );
}

function Row({
  value,
  keywords,
  query,
  title,
  subtitle,
  meta,
  lead,
  onSelect,
}: {
  value: string;
  keywords?: string[];
  query: string;
  title: string;
  subtitle?: string;
  meta?: string;
  lead: React.ReactNode;
  onSelect: () => void;
}) {
  return (
    <Command.Item
      value={value}
      keywords={keywords}
      onSelect={onSelect}
      className="group data-[selected=true]:bg-soft flex cursor-pointer items-center gap-3 rounded-2xl px-3 py-[9px] text-sm"
    >
      <span className="bg-soft group-data-[selected=true]:bg-card grid size-[34px] shrink-0 place-items-center rounded-full text-xs font-bold">
        {lead}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-semibold">
          {splitMatch(title, query).map((p, i) =>
            p.match ? (
              <mark
                key={i}
                className="bg-transparent font-extrabold text-inherit underline underline-offset-[3px]"
              >
                {p.text}
              </mark>
            ) : (
              <span key={i}>{p.text}</span>
            ),
          )}
        </span>
        {subtitle && <span className="text-mute truncate text-xs">{subtitle}</span>}
      </span>
      {meta && <span className="text-mute text-xs whitespace-nowrap">{meta}</span>}
      <CornerDownLeft className="text-mute hidden size-3.5 group-data-[selected=true]:block" />
    </Command.Item>
  );
}
