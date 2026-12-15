/** The Settings groups and their pages, in the order the settings nav shows them. */

/** Settings pages in five groups (decided 2026-12-07, option B in settings-nav-options.html). */
export type SettingsGroup = { key: string; label: string; tabs: { key: string; label: string }[] };
export const GROUPS: SettingsGroup[] = [
  {
    key: "workspace",
    label: "Workspace",
    tabs: [
      { key: "users", label: "Users & Roles" },
      { key: "teams", label: "Teams" },
      { key: "organisation", label: "Organisation" },
      { key: "industry", label: "Industry & wording" },
      { key: "billing", label: "Billing" },
      { key: "audit", label: "Audit log" },
      { key: "privacy", label: "Data protection" },
    ],
  },
  {
    key: "selling",
    label: "Selling",
    tabs: [
      { key: "stages", label: "Pipeline stages" },
      { key: "sectors", label: "Sectors" },
      { key: "fields", label: "Custom fields" },
      { key: "record-types", label: "Record types" },
      { key: "rules", label: "Recommendations" },
    ],
  },
  {
    key: "leads",
    label: "Leads",
    tabs: [
      { key: "lead-profile", label: "Lead profile" },
      { key: "lead-sources", label: "Lead sources" },
      { key: "handover", label: "Handover" },
    ],
  },
  {
    key: "messaging",
    label: "Messaging",
    tabs: [
      { key: "whatsapp", label: "WhatsApp" },
      { key: "comms", label: "Messaging rules" },
      { key: "dnc", label: "Do not contact" },
    ],
  },
  {
    key: "connections",
    label: "Connections",
    tabs: [
      { key: "integrations", label: "Integrations" },
      { key: "webhooks", label: "Webhooks" },
      { key: "keys", label: "API keys" },
      { key: "api", label: "API docs" },
    ],
  },
];
