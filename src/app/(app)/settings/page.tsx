import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { forbidden } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import { listApiKeys, listAudit, listUsers } from "@/modules/cims/queries";
import { parseAuditParams } from "@/modules/cims/service";

import { ApiKeysTab } from "./api-keys-tab";
import { AuditTab } from "./audit-tab";
import { UsersTab } from "./users-tab";

export const metadata: Metadata = { title: "Settings" };

const TABS = [
  { key: "users", label: "Users & Roles" },
  { key: "audit", label: "Audit log" },
  { key: "keys", label: "API keys" },
] as const;

/** Settings holds users, the audit log and API keys: admins only (security doc, TC-02). */
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user || !can(user, "admin.manage")) forbidden();
  const raw = await searchParams;
  const tab = raw.tab === "audit" ? "audit" : raw.tab === "keys" ? "keys" : "users";

  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">Settings</h1>
      <nav aria-label="Settings sections" className="flex gap-1.5 overflow-x-auto">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={t.key === "users" ? "/settings" : `/settings?tab=${t.key}`}
            aria-current={tab === t.key ? "page" : undefined}
            className={cn(
              "rounded-full px-4 py-2 text-sm font-semibold whitespace-nowrap transition-colors",
              tab === t.key ? "bg-ink text-shell" : "bg-card hover:bg-soft",
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      <Suspense>
        {tab === "keys" ? (
          <ApiKeysTab
            keys={await listApiKeys(user).catch(() => "error" as const)}
            users={(await listUsers(user).catch(() => [])).filter((u) => u.active)}
            meId={user.id}
          />
        ) : tab === "audit" ? (
          <AuditTab
            params={parseAuditParams(raw)}
            result={await listAudit(user, parseAuditParams(raw)).catch(() => "error" as const)}
          />
        ) : (
          <UsersTab users={await listUsers(user).catch(() => "error" as const)} meId={user.id} />
        )}
      </Suspense>
    </>
  );
}
