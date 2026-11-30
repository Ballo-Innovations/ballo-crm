import type { Metadata } from "next";
import { Suspense } from "react";
import { forbidden } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { listUsers } from "@/modules/cims/queries";

import { UsersTab } from "./users-tab";

export const metadata: Metadata = { title: "Settings" };

/** Settings holds users, the audit log and API keys: admins only (security doc, TC-02). */
export default async function SettingsPage() {
  const user = await getSessionUser();
  if (!user || !can(user, "admin.manage")) forbidden();
  const users = await listUsers(user).catch(() => "error" as const);
  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">Settings</h1>
      <nav aria-label="Settings sections" className="flex gap-1.5 overflow-x-auto">
        <span
          aria-current="page"
          className="bg-ink text-shell rounded-full px-4 py-2 text-sm font-semibold whitespace-nowrap"
        >
          Users &amp; Roles
        </span>
      </nav>
      <Suspense>
        <UsersTab users={users} meId={user.id} />
      </Suspense>
    </>
  );
}
