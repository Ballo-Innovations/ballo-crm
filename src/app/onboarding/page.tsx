import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { CompassMark } from "@/components/shared/compass-mark";
import { getSessionUser } from "@/lib/auth";
import { HOME_PATH } from "@/lib/auth-routes";
import { can } from "@/lib/rbac";
import { siteConfig } from "@/lib/site";
import { getCurrentOrganisation, getOrganisationSettings } from "@/modules/organisations/queries";

import { OnboardingWizard } from "./onboarding-wizard";

export const metadata: Metadata = { title: "Set up your workspace" };

/**
 * First-run setup for a new organisation (ADR-005): describe the business, review the pipeline
 * stages and starter products Brutus drafts, confirm. Admins only, and only until it is done;
 * everyone else goes to the app.
 */
export default async function OnboardingPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fonboarding");
  const organisation = await getCurrentOrganisation(user);
  if (!organisation || organisation.onboarded || !can(user, "admin.manage")) redirect(HOME_PATH);

  return (
    <main className="bg-shell text-ink min-h-dvh px-4 py-6 md:py-10">
      <div className="mx-auto flex w-full max-w-[760px] flex-col gap-6">
        <div className="flex items-center gap-2.5 text-xl font-bold">
          <CompassMark label={siteConfig.name} />
          <span aria-hidden>{siteConfig.name}</span>
        </div>
        <OnboardingWizard
          company={organisation.name}
          firstName={user.name.split(" ")[0] ?? ""}
          locale={await getOrganisationSettings(user)}
        />
      </div>
    </main>
  );
}
