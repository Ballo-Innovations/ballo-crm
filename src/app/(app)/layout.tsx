import { redirect } from "next/navigation";

import { AppShell } from "@/components/shell/app-shell";
import { getSessionUser } from "@/lib/auth";
import { navFor } from "@/lib/rbac";
import { countOpenInsights } from "@/modules/intelligence/queries";

/**
 * App shell: sidebar, rounded content panel and top bar (E0-07), signed-in users only (E0-04).
 * The middleware already redirects; this check keeps the pages safe if it is ever bypassed.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  // The bell opens the insights feed; its dot shows only when something there is unread.
  const seesInsights = navFor(user.role).some((item) => item.href === "/intelligence");
  const openInsights = seesInsights ? await countOpenInsights(user).catch(() => 0) : 0;
  return (
    <AppShell user={{ name: user.name, role: user.role }} openInsights={openInsights}>
      {children}
    </AppShell>
  );
}
