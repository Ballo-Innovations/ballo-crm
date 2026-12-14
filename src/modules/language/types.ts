// language module - types (E21-20). The interface language is each person's own choice in one
// organisation. English is the source: every message is keyed by its English text, so a string
// with no translation simply stays English.

import { z } from "zod";

export const LANGUAGE_CODES = ["en", "bem", "nya", "toi"] as const;
export type LanguageCode = (typeof LANGUAGE_CODES)[number];

export const languageSchema = z.object({
  language: z.enum(LANGUAGE_CODES, { error: "Choose a language from the list." }),
});

/**
 * The English strings the catalogues translate: the shell, the menu, common buttons and the
 * shared page states. `{name}` marks a value put in at run time.
 */
export const SOURCE_MESSAGES = [
  // Menu
  "Dashboard",
  "Pipeline",
  "Leads",
  "Accounts",
  "Contracts",
  "Payments",
  "Communications",
  "Settings",
  "Records",
  "Executive",
  "Sales",
  "Team",
  "Forecast",
  "Insights",
  "All accounts",
  "Key accounts",
  "Products",
  "All contracts",
  "Renewals",
  "Templates",
  "Invoices",
  "Engagement",
  "Messages",
  "Content studio",
  "Campaigns",
  "Events",
  // Shell
  "Skip to content",
  "Main navigation",
  "Expand sidebar",
  "Collapse sidebar",
  "Open menu",
  "Close menu",
  "Platform console",
  "Sign out",
  "Search {a}, {b}, {c}…",
  "accounts",
  "leads",
  "opportunities",
  "{count} unread",
  "{title} views",
  "Language",
  "Draft translation, awaiting review",
  "Your language was changed.",
  // Roles
  "Admin",
  "Sales manager",
  "Sales rep",
  "Marketing",
  "Legal",
  "Read only",
  // Common buttons
  "Save",
  "Save changes",
  "Saving",
  "Cancel",
  "Delete",
  "Remove",
  "Close",
  "Open",
  "Done",
  "Back",
  "Next",
  "Continue",
  "Skip",
  "Add",
  "Edit",
  "Create",
  "Update",
  "Send",
  "Search",
  "Filter",
  "Apply",
  "Clear",
  "Clear search",
  "Export",
  "Import CSV",
  "Download",
  "Upload",
  "Copy",
  "Copy link",
  "View",
  "Confirm",
  "Connect",
  "Disconnect",
  "Retry",
  "Try again",
  "Contact support",
  "Sign in",
  "Finish later",
  "Show older",
  "Yes",
  "No",
  // Page states
  "Loading",
  "Check the spelling or try a company or contact name.",
  "The server didn't respond. Your data is safe: try again in a moment.",
  "Nothing matches",
  "Not available",
  "No results yet",
  "No accounts yet",
  "No messages yet",
  "No templates yet",
  "No products yet",
  "No users yet",
  "No teams yet",
] as const;

export type SourceMessage = (typeof SOURCE_MESSAGES)[number];

/** One language's translations. A missing entry falls back to English. */
export type Catalogue = {
  code: LanguageCode;
  /** The language's name in English and in itself ("Bemba", "Ichibemba"). */
  name: string;
  nativeName: string;
  /** The `lang` attribute for the page (BCP 47). */
  htmlLang: string;
  /**
   * True once a fluent speaker has read every entry. An unreviewed language is offered as a
   * draft on dev and stage, and is not offered in production.
   */
  reviewed: boolean;
  messages: Partial<Record<SourceMessage, string>>;
};

/** What the picker lists. */
export type LanguageOption = {
  code: LanguageCode;
  name: string;
  nativeName: string;
  reviewed: boolean;
};

/** Text by English source, for the client. Empty for English. */
export type Messages = Readonly<Record<string, string>>;

/** What the app layout hands the shell: this person's language and its messages. */
export type LanguageView = {
  code: LanguageCode;
  htmlLang: string;
  messages: Messages;
  languages: LanguageOption[];
};
