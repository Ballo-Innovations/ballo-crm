import { Suspense } from "react";

import { PageSettingsDialog } from "@/components/settings/page-settings-dialog";
import {
  PAGE_SETTINGS,
  PAGE_SETTINGS_PARAM,
  PAGE_SETTINGS_TITLE,
} from "@/components/settings/page-settings-map";
import type { SessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";

import { SettingsContent, type SettingsRaw } from "./settings-content";

/**
 * The gear in a page's header and the dialog it opens with that page's settings (the ones in
 * PAGE_SETTINGS). Admins only, like Settings; everyone else sees nothing. The open tab is in
 * the URL (`?settings=stages`), read here so the dialog renders the same content as /settings.
 */
export function PageSettings({
  user,
  page,
  raw,
}: {
  user: SessionUser;
  page: keyof typeof PAGE_SETTINGS;
  raw: SettingsRaw;
}) {
  const tabs = PAGE_SETTINGS[page];
  if (!tabs || !can(user, "admin.manage")) return null;
  const asked = raw[PAGE_SETTINGS_PARAM];
  const active = tabs.find((t) => t.key === asked) ?? null;
  const contentRaw: SettingsRaw =
    active?.ft && typeof raw.ft !== "string" ? { ...raw, ft: active.ft } : raw;
  return (
    <PageSettingsDialog pageTitle={PAGE_SETTINGS_TITLE[page]} tabs={tabs} active={active?.key ?? null}>
      {active && (
        <Suspense>
          <SettingsContent user={user} tab={active.key} raw={contentRaw} inPage />
        </Suspense>
      )}
    </PageSettingsDialog>
  );
}
