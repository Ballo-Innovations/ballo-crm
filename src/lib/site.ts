export const siteConfig = {
  name: "BalloCRM",
  tagline: "Commercial Operations & B2B CRM Intelligence Platform",
  description:
    "One commercial operating system: every account, deal, contract and engagement in one place, with explainable grading, a Vertical Sales Index and cross-sell recommendations.",
} as const;

export type NavItem = {
  title: string;
  href: string;
  /** Kit epic(s) that build this module - see docs/04-delivery/03-tickets.csv. */
  epic: string;
  /** Primary spec for the module, relative to the repo root. */
  spec: string;
  summary: string;
  /**
   * The pages this item holds as tabs, in order (the first is the item's own page). Each stays
   * at its own URL; the menu highlights the item on any of them. `capability` hides a tab from
   * roles that may not open it.
   */
  tabs?: NavTab[];
};

export type NavTab = {
  title: string;
  href: string;
  capability?: "dashboards.executive" | "abm.manage" | "contracts.send" | "admin.manage";
};

/**
 * Nav order and names follow docs/03-design/01-design-system.md "Layout".
 * Challenge terms (ABM, VSI, CIMS) live inside these modules: ABM in Accounts,
 * VSI in Dashboard (Forecast tab), CIMS in Settings. Related pages share one item as tabs.
 */
export const primaryNav: NavItem[] = [
  {
    title: "Dashboard",
    href: "/dashboard",
    epic: "E6",
    spec: "docs/01-product/03-vsi-and-dashboards-spec.md",
    summary:
      "Executive and sales dashboards, the weighted forecast with the Vertical Sales Index, and the insights feed.",
    tabs: [
      { title: "Executive", href: "/dashboard", capability: "dashboards.executive" },
      { title: "Sales", href: "/dashboard/sales" },
      { title: "Team", href: "/dashboard/team", capability: "dashboards.executive" },
      { title: "Forecast", href: "/forecast" },
      { title: "Insights", href: "/intelligence" },
    ],
  },
  {
    title: "Pipeline",
    href: "/pipeline",
    epic: "E4",
    spec: "docs/03-design/02-wireframes.md",
    summary:
      "Opportunity Kanban with weighted totals, score drawer and Focus List, and the Kit library (battlecards, playbook and materials) each deal's Sales kit tab draws on.",
    tabs: [
      { title: "All opportunities", href: "/pipeline" },
      { title: "Kit library", href: "/pipeline/kit", capability: "abm.manage" },
    ],
  },
  {
    title: "Leads",
    href: "/leads",
    epic: "E1",
    spec: "docs/03-design/02-wireframes.md",
    summary: "Lead capture, qualification and grading, and conversion to opportunities.",
  },
  {
    title: "Accounts",
    href: "/accounts",
    epic: "E2, E3",
    spec: "docs/03-design/02-wireframes.md",
    summary:
      "Account list and Account 360: contacts, services, timeline, plus ABM (strategic accounts, buying committee, account plan).",
    tabs: [
      { title: "All accounts", href: "/accounts" },
      { title: "Key accounts", href: "/accounts?tab=abm", capability: "abm.manage" },
      { title: "Products", href: "/products" },
    ],
  },
  {
    title: "Contracts",
    href: "/contracts",
    epic: "E7",
    spec: "docs/03-design/02-wireframes.md",
    summary: "Templates, PDF generation, e-signature and renewals.",
    tabs: [
      { title: "All contracts", href: "/contracts" },
      { title: "Renewals", href: "/contracts/renewals" },
      { title: "Templates", href: "/contracts/templates", capability: "admin.manage" },
    ],
  },
  {
    title: "Payments",
    href: "/payments",
    epic: "E21",
    spec: "docs/01-product/01-PRD.md",
    summary:
      "Pledges and recurring payments, mobile money collection with receipts, and invoices raised from quotes and contracts.",
    tabs: [
      { title: "Payments", href: "/payments" },
      { title: "Invoices", href: "/invoices" },
    ],
  },
  {
    title: "Communications",
    href: "/engagement",
    epic: "E3, E9, E14, E19",
    spec: "docs/03-design/02-wireframes.md",
    summary:
      "Engagement (tours, demos, events), messages by SMS, email and WhatsApp, the template library, Content studio and campaigns.",
    tabs: [
      { title: "Engagement", href: "/engagement" },
      { title: "Messages", href: "/messages" },
      { title: "Templates", href: "/templates" },
      { title: "Content studio", href: "/studio" },
      { title: "Campaigns", href: "/campaigns" },
      { title: "Events", href: "/events" },
    ],
  },
  {
    title: "Settings",
    href: "/settings",
    epic: "E8, E9",
    spec: "docs/02-architecture/05-security-rbac-audit.md",
    summary: "CIMS admin: users and roles, audit log, API keys, integrations log, data protection.",
  },
];
