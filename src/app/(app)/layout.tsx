import { redirect } from "next/navigation";

import { signOutAction } from "@/app/login/actions";
import { IndustryProvider } from "@/components/industry/industry-provider";
import { LanguageProvider } from "@/components/language/language-provider";
import { CustomFieldsProvider } from "@/components/customfields/custom-fields-provider";
import { AppButton } from "@/components/shared/app-button";
import { OrganisationLocaleProvider } from "@/components/shared/organisation-locale";
import { StageSettingsProvider } from "@/components/pipeline/stage-settings";
import { SectorsProvider } from "@/components/sectors/sectors-provider";
import { RoleProvider } from "@/components/shell/role-context";
import { AppShell } from "@/components/shell/app-shell";
import { getSessionIdentity } from "@/lib/auth";
import { formatFor } from "@/lib/format";
import { getOrganisationLocale } from "@/lib/organisation";
import { readOnlyReason } from "@/lib/organisation-access";
import { can } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { loadDefs } from "@/modules/customfields/queries";
import { getSetupChecklist, getUnfinishedDraft } from "@/modules/onboarding/chat-mutations";
import { draftIndustryView } from "@/modules/onboarding/chat-service";
import { getIndustryView } from "@/modules/industry/queries";
import { getMyLanguage } from "@/modules/language/queries";
import { countUnreadConversations } from "@/modules/messages/queries";
import { getRecordTypesNav } from "@/modules/recordtypes/queries";
import { getStageConfig } from "@/modules/pipeline/queries";
import { getCurrentOrganisation, listMyOrganisations } from "@/modules/organisations/queries";
import type { CurrentOrganisation } from "@/modules/organisations/types";
import { isPlatformAdmin } from "@/modules/platform/queries";
import { listSectorOptions } from "@/modules/sectors/queries";

/**
 * App shell: sidebar, rounded content panel and top bar (E0-07), signed-in users only (E0-04).
 * The middleware already redirects; this check keeps the pages safe if it is ever bypassed.
 * The session names one organisation (ADR-005): a session whose organisation is gone or
 * suspended gets a plain notice with a way out (no redirect: the login page would send a
 * signed-in person straight back here). An admin who has not finished setting theirs up gets the
 * rest of the setup in the Brutus dock.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // The identity, not `getSessionUser`: that one is null for a suspended organisation, and its
  // members must reach the notice below instead of bouncing between here and the login page.
  const user = await getSessionIdentity();
  if (!user) redirect("/login");
  const db = tenantDb(user.organisationId);
  const [
    organisation,
    mine,
    stageConfig,
    platformAdmin,
    unreadMessages,
    sectors,
    customFields,
    locale,
    industry,
    recordTypes,
    language,
  ] = await Promise.all([
    getCurrentOrganisation(user),
    listMyOrganisations(user),
    getStageConfig(db),
    isPlatformAdmin(user.id),
    countUnreadConversations(user),
    listSectorOptions(db),
    // E18-03: the active custom fields, for every record form, drawer and list.
    loadDefs(db, undefined, { activeOnly: true }).catch(() => []),
    getOrganisationLocale(user.organisationId),
    // E20: the organisation's words and switched-off features.
    getIndustryView(user.organisationId),
    // E22: the organisation's own record types, for the menu.
    getRecordTypesNav(user.organisationId).catch(() => []),
    // E21-20: the language this person reads the interface in.
    getMyLanguage(user),
  ]);
  if (!organisation || organisation.status === "SUSPENDED") {
    return <OrganisationUnavailable name={organisation?.name ?? null} />;
  }
  // D2: an admin who has not finished setting up lands in the app; the Brutus dock offers the
  // rest of the setup as a checklist.
  const [setup, draft] = organisation.onboarded
    ? [null, null]
    : await Promise.all([getSetupChecklist(user), getUnfinishedDraft(user)]);
  // Not set up yet: once a kind is chosen in the setup chat, the app already uses its words.
  const words = {
    ...(organisation.onboarded ? industry : draftIndustryView(draft, industry)),
    recordTypes,
  };
  return (
    // The shell is inside too: the notification bell shows times.
    <OrganisationLocaleProvider locale={locale}>
      <IndustryProvider view={words}>
        <LanguageProvider view={language}>
          <AppShell
            user={{ name: user.name, role: user.role, platformAdmin }}
            organisation={{
              name: organisation.name,
              trialDaysLeft: organisation.trialDaysLeft,
              // E12-11, E12-10: read-only after the trial, or once a paid month has run out, until
              // an admin pays.
              readOnly: readOnlyNotice(
                organisation,
                can(user, "admin.manage"),
                formatFor(locale).date,
              ),
              others: mine.filter((o) => !o.current).map(({ id, name }) => ({ id, name })),
            }}
            badges={{ "/engagement": unreadMessages }}
            setup={setup}
          >
            <RoleProvider role={user.role}>
              <StageSettingsProvider config={stageConfig}>
                <SectorsProvider sectors={sectors}>
                  <CustomFieldsProvider defs={customFields}>{children}</CustomFieldsProvider>
                </SectorsProvider>
              </StageSettingsProvider>
            </RoleProvider>
          </AppShell>
        </LanguageProvider>
      </IndustryProvider>
    </OrganisationLocaleProvider>
  );
}

function readOnlyNotice(
  organisation: CurrentOrganisation,
  admin: boolean,
  formatDate: (at: Date) => string,
) {
  if (organisation.access !== "READ_ONLY") return null;
  const reason = readOnlyReason(organisation);
  const ended = reason === "PAYMENT_OVERDUE" ? organisation.paidUntil : organisation.trialEndsAt;
  return { reason, endedOn: ended ? formatDate(ended) : null, admin };
}

function OrganisationUnavailable({ name }: { name: string | null }) {
  return (
    <main className="bg-shell text-ink grid min-h-dvh place-items-center px-4">
      <div className="bg-card rounded-card w-full max-w-[480px] p-8">
        <h1 className="text-2xl font-semibold">
          {name ? `${name} is suspended` : "This organisation is no longer available"}
        </h1>
        <p className="text-mute mt-2 text-[15px]">
          {name
            ? "Nobody can open it for now. Ask your admin, or talk to the BalloCRM team to bring it back."
            : "Sign out and sign in again to open another organisation you belong to."}
        </p>
        <form action={signOutAction} className="mt-6">
          <AppButton type="submit">Sign out</AppButton>
        </form>
      </div>
    </main>
  );
}
