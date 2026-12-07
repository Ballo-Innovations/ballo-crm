import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { HOME_PATH } from "@/lib/auth-routes";
import { can } from "@/lib/rbac";
import { getChat } from "@/modules/onboarding/chat-mutations";
import { getCurrentOrganisation } from "@/modules/organisations/queries";

import { SetupChat } from "./setup-chat";

export const metadata: Metadata = { title: "Set up your workspace" };

/**
 * First-run setup for a new organisation (ADR-005), as a conversation with Brutus: what you do,
 * who you serve, your website. The workspace builds on the left as you answer; the saved
 * conversation resumes on reload. Admins only, and only until it is done.
 */
export default async function OnboardingPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fonboarding");
  const organisation = await getCurrentOrganisation(user);
  if (!organisation || organisation.onboarded || !can(user, "admin.manage")) redirect(HOME_PATH);

  return <SetupChat initial={await getChat(user)} company={organisation.name} />;
}
