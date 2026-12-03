/**
 * The LeadSource rows every organisation starts with (E13-04). The seed runs in the migrate
 * image, which has no src/, so this mirrors the source registry
 * (src/modules/leadgen/sources/registry.ts): the built E9-09 webhook channels on, every other
 * source off. src/modules/leadgen/sources/registry.test.ts fails when the two differ.
 */
export const LEAD_SOURCE_SEED: readonly { key: string; enabled: boolean }[] = [
  { key: "web-form", enabled: true },
  { key: "email", enabled: true },
  { key: "sms", enabled: true },
  { key: "api", enabled: true },
  { key: "renewals", enabled: false },
  { key: "expansion", enabled: false },
  { key: "winback", enabled: false },
  { key: "engagement", enabled: false },
  { key: "referral", enabled: true },
  { key: "events", enabled: true },
  { key: "csv-import", enabled: false },
  { key: "chat-widget", enabled: true },
  { key: "whatsapp", enabled: true },
  { key: "facebook-messenger", enabled: true },
  { key: "instagram-dm", enabled: true },
  { key: "meta-lead-ads", enabled: true },
  { key: "meta-comments", enabled: true },
  { key: "linkedin-lead-forms", enabled: false },
  { key: "linkedin-companies", enabled: false },
  { key: "telephony", enabled: true },
  { key: "calendar", enabled: false },
  { key: "mailbox", enabled: false },
  { key: "x", enabled: false },
  { key: "tiktok-leads", enabled: true },
  { key: "google-ads-leads", enabled: true },
  { key: "tenders", enabled: false },
  { key: "prospecting", enabled: false },
  { key: "lookalikes", enabled: false },
  { key: "news", enabled: false },
  { key: "regulator", enabled: false },
  { key: "registry", enabled: false },
  { key: "directories", enabled: false },
  { key: "job-postings", enabled: false },
  { key: "watched-pages", enabled: false },
  { key: "intent", enabled: false },
];
