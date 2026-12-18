/**
 * The settings that belong to each page, opened from the gear in that page's header, so an
 * admin changes them where they show instead of going to Settings. Settings keeps all of them.
 * `ft`: the custom fields record type the Fields tab opens on from that page.
 */
export type PageSettingsTab = { key: string; label: string; ft?: string };

export const PAGE_SETTINGS: Record<string, PageSettingsTab[]> = {
  "/pipeline": [
    { key: "stages", label: "Stages" },
    { key: "rules", label: "Recommendations" },
    { key: "fields", label: "Deal fields", ft: "deals" },
    { key: "record-types", label: "Record types" },
  ],
  "/forecast": [{ key: "stages", label: "Stages and win chance" }],
  "/leads": [
    { key: "lead-profile", label: "Lead profile" },
    { key: "lead-sources", label: "Lead sources" },
    { key: "handover", label: "Handover" },
    { key: "fields", label: "Lead fields", ft: "leads" },
    { key: "dnc", label: "Do not contact" },
  ],
  "/accounts": [
    { key: "sectors", label: "Sectors" },
    { key: "fields", label: "Account fields", ft: "accounts" },
    { key: "industry", label: "Industry & wording" },
  ],
  "/engagement": [
    { key: "whatsapp", label: "WhatsApp" },
    { key: "comms", label: "Messaging rules" },
    { key: "dnc", label: "Do not contact" },
  ],
  "/messages": [
    { key: "whatsapp", label: "WhatsApp" },
    { key: "comms", label: "Messaging rules" },
    { key: "dnc", label: "Do not contact" },
  ],
  "/campaigns": [
    { key: "comms", label: "Messaging rules" },
    { key: "dnc", label: "Do not contact" },
  ],
  "/templates": [
    { key: "comms", label: "Messaging rules" },
    { key: "whatsapp", label: "WhatsApp" },
  ],
  "/intelligence": [
    { key: "rules", label: "Recommendations" },
    { key: "sectors", label: "Sectors" },
  ],
  "/records": [{ key: "record-types", label: "Record types" }],
};

/** The page's name in the dialog's title ("Communications settings"), as the menu calls it. */
export const PAGE_SETTINGS_TITLE: Record<string, string> = {
  "/pipeline": "Pipeline",
  "/forecast": "Forecast",
  "/leads": "Leads",
  "/accounts": "Accounts",
  "/engagement": "Communications",
  "/messages": "Messages",
  "/campaigns": "Campaigns",
  "/templates": "Templates",
  "/intelligence": "Intelligence",
  "/records": "Record",
};

/** The URL parameter that opens a page's settings: `?settings=<tab>`. */
export const PAGE_SETTINGS_PARAM = "settings";
