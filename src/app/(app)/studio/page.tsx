import { forbidden, redirect } from "next/navigation";

import { SectionHeader } from "@/components/shell/section-header";
import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";

import { StudioView } from "./studio-view";

export const metadata = { title: "Content studio" };

/**
 * Content studio (Communications): email templates with a block designer, SMS and WhatsApp
 * message templates, WhatsApp templates for Meta, a content plan and the brand kit. Front end
 * only for now: everything is kept in this browser.
 */
export default async function StudioPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fstudio");
  if (!can(user, "engagement.log")) forbidden();
  return (
    <>
      <SectionHeader />
      <StudioView />
    </>
  );
}
