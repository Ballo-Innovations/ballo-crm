import { Suspense } from "react";
import { forbidden, redirect } from "next/navigation";

import { SectionHeader } from "@/components/shell/section-header";
import { GhostRows, LoaderPill } from "@/components/shared/page-states";
import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getStudio, studioViewer } from "@/modules/studio/queries";

import { StudioView } from "./studio-view";

export const metadata = { title: "Content studio" };

/** The editors that lived here (email, SMS and WhatsApp, Meta approval) are in Templates now. */
const MOVED = new Set(["email", "messages", "whatsapp"]);

/**
 * Content studio (Communications): the content plan and the brand kit, saved on the server for
 * the whole team. Templates and their editors live on the Templates tab.
 */
export default async function StudioPage({
  searchParams,
}: {
  searchParams: Promise<{ section?: string | string[] }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fstudio");
  if (!can(user, "engagement.log")) forbidden();
  const { section } = await searchParams;
  if (typeof section === "string" && MOVED.has(section)) redirect("/templates");
  const data = await getStudio(user).catch(() => "error" as const);
  return (
    <>
      <SectionHeader />
      <Suspense
        fallback={
          <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
            <LoaderPill label="Loading the studio" />
            <GhostRows count={5} />
          </section>
        }
      >
        <StudioView data={data} viewer={studioViewer(user)} />
      </Suspense>
    </>
  );
}
