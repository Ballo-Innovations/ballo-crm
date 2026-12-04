import { forbidden, redirect } from "next/navigation";

import { PlaybookManager } from "@/components/playbook/playbook-manager";
import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getPlaybook } from "@/modules/playbook/queries";

export const metadata = { title: "Playbook" };

/**
 * /playbook (E15-08): approved answers to objections and the discovery questions for each
 * product at each stage. Everyone reads; admins and managers keep them.
 */
export default async function PlaybookPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fplaybook");
  if (!can(user, "records.view")) forbidden();
  const view = await getPlaybook(user).catch(() => "error" as const);
  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">Playbook</h1>
      <PlaybookManager view={view} />
    </>
  );
}
