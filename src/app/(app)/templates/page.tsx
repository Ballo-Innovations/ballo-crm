import { SectionHeader } from "@/components/shell/section-header";
import { forbidden, redirect } from "next/navigation";

import { TemplatesManager } from "@/components/templates/templates-manager";
import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { listTemplates, TEMPLATE_APPROVERS, TEMPLATE_MANAGERS } from "@/modules/templates/queries";

export const metadata = { title: "Message templates" };

/**
 * Templates (Communications): the library of SMS, email and WhatsApp templates. Managers,
 * admins and marketing write them, with the email designer, WhatsApp parts for Meta and Brutus;
 * reps see them and use them from New message. With approval on, marketing's wait for a manager.
 */
export default async function TemplatesPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Ftemplates");
  if (!can(user, "engagement.log")) forbidden();
  const templates = await listTemplates(user).catch(() => "error" as const);

  return (
    <>
      <SectionHeader />
      <TemplatesManager
        templates={templates}
        canManage={TEMPLATE_MANAGERS.includes(user.role)}
        canApprove={TEMPLATE_APPROVERS.includes(user.role)}
      />
    </>
  );
}
