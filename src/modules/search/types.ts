/** One ⌘K result (E8-06). */
export type SearchGroup =
  "Accounts" | "Contacts" | "Opportunities" | "Contracts" | "Products" | "Objections";

export type SearchResult = {
  id: string;
  group: SearchGroup;
  title: string;
  subtitle: string;
  initials: string;
  href: string;
};

export const SEARCH_GROUPS: SearchGroup[] = [
  "Accounts",
  "Contacts",
  "Opportunities",
  "Contracts",
  "Products",
  "Objections",
];
export const SEARCH_PER_GROUP = 5;
