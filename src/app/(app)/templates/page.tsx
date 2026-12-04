import Link from "next/link";
import { forbidden, redirect } from "next/navigation";

import { TemplatesManager } from "@/components/templates/templates-manager";
import { getSessionUser } from "@/lib/auth";
import { listTemplates, TEMPLATE_MANAGERS } from "@/modules/templates/queries";

export const metadata = { title: "Message templates" };

/**
 * /templates (E14-04): where managers and admins write the message templates reps insert.
 * Admins also reach it from Settings; managers have no Settings, so it has its own page.
 */
export default async function TemplatesPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Ftemplates");
  if (!TEMPLATE_MANAGERS.includes(user.role)) forbidden();
  const templates = await listTemplates(user).catch(() => "error" as const);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="text-[26px] font-bold tracking-tight">Message templates</h1>
        <Link href="/engagement" className="text-mute hover:text-ink text-sm underline">
          Back to Engagement
        </Link>
      </div>
      <TemplatesManager templates={templates} />
    </>
  );
}
