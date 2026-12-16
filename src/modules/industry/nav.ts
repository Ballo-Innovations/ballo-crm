// industry module - the menu in the organisation's words, without switched-off features (E20-04,
// E20-06). Pure.

import type { NavItem, NavTab } from "@/lib/site";

import { recordsNavItem } from "@/modules/recordtypes/service";
import type { RecordTypeNav } from "@/modules/recordtypes/types";

import { pathEnabled, word } from "./service";
import type { FeatureKey, NounKey, Vocabulary } from "./types";

/** Menu items named after a record type, by href. */
const ITEM_NOUN: Record<string, { noun: NounKey; plural: boolean }> = {
  "/pipeline": { noun: "pipeline", plural: false },
  "/leads": { noun: "lead", plural: true },
  "/accounts": { noun: "account", plural: true },
  "/contracts": { noun: "contract", plural: true },
};

function tabTitle(tab: NavTab, v: Vocabulary): string {
  if (tab.href === "/pipeline") return `All ${word(v, "deal", { plural: true, lower: true })}`;
  if (tab.href === "/accounts") return `All ${word(v, "account", { plural: true, lower: true })}`;
  if (tab.href === "/accounts?tab=abm")
    return `Key ${word(v, "account", { plural: true, lower: true })}`;
  if (tab.href === "/engagement") {
    // B2B keeps "Engagement" as the area's name; other words read better in the plural.
    const n = v.nouns.engagement;
    return n.one === "Engagement" ? "Engagement" : n.many;
  }
  if (tab.href === "/events") return v.nouns.event.many;
  if (tab.href === "/contracts") return `All ${word(v, "contract", { plural: true, lower: true })}`;
  if (tab.href === "/products") return v.nouns.product.many;
  return tab.title;
}

/**
 * The menu as this organisation sees it: items and tabs renamed in its words, items and tabs
 * that belong to a switched-off feature left out, and its own record types (E22) as one more
 * item just before Settings.
 */
export function localiseNav(
  nav: readonly NavItem[],
  v: Vocabulary,
  disabled: readonly FeatureKey[],
  recordTypes: readonly RecordTypeNav[] = [],
): NavItem[] {
  const items = nav
    .filter((item) => pathEnabled(item.href, disabled))
    .map((item) => {
      const named = ITEM_NOUN[item.href];
      const title = named ? word(v, named.noun, { plural: named.plural }) : item.title;
      const tabs = item.tabs
        ?.filter((t) => pathEnabled(t.href, disabled))
        .map((t) => ({ ...t, title: tabTitle(t, v) }));
      return { ...item, title, ...(tabs ? { tabs } : {}) };
    });
  const records = recordsNavItem(recordTypes);
  if (!records) return items;
  const settings = items.findIndex((i) => i.href === "/settings");
  const at = settings < 0 ? items.length : settings;
  return [...items.slice(0, at), records, ...items.slice(at)];
}
