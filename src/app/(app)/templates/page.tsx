import { Suspense } from "react";
import { Role } from "@prisma/client";
import { forbidden, redirect } from "next/navigation";

import { PageSettings } from "@/app/(app)/settings/page-settings";
import { TemplatesView } from "@/components/templates/templates-view";
import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { ROLE_LABEL } from "@/modules/cims/types";
import { DEFAULT_PACK } from "@/modules/industry/packs";
import { getIndustrySettings } from "@/modules/industry/queries";
import { starterSetFor } from "@/modules/templates/mutations";
import {
  listTemplateLibrary,
  previewPeople,
  TEMPLATE_APPROVERS,
  TEMPLATE_MANAGERS,
} from "@/modules/templates/queries";
import { withoutChannel } from "@/modules/templates/service";

import Loading from "./loading";

export const metadata = { title: "Message templates" };

/**
 * Templates (Communications): the organisation's SMS, email and WhatsApp messages, written once
 * and reused with each person's details filled in. Managers, admins and marketing write them;
 * reps read them here and use them from New message. With approval on, marketing's wait for a
 * manager. The detail opens from `?open=<id>`; `?open=new` opens the editor.
 */
export default async function TemplatesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Ftemplates");
  if (!can(user, "engagement.log")) forbidden();
  const raw = await searchParams;
  const [templates, people, industry] = await Promise.all([
    listTemplateLibrary(user).catch(() => "error" as const),
    previewPeople(user).catch(() => []),
    getIndustrySettings(user.organisationId).catch(() => ({ pack: DEFAULT_PACK })),
  ]);

  return (
    <Suspense fallback={<Loading />}>
      <TemplatesView
        templates={templates}
        people={people}
        viewer={{
          canManage: TEMPLATE_MANAGERS.includes(user.role),
          canApprove: TEMPLATE_APPROVERS.includes(user.role),
        }}
        me={{ name: user.name, role: ROLE_LABEL[user.role] }}
        canSetRules={user.role === Role.ADMIN}
        starterText={starterText(industry.pack)}
        settings={<PageSettings user={user} page="/templates" raw={raw} />}
      />
    </Suspense>
  );
}

/** The starter set in a few words, for the empty list: the pack's own messages where it has them. */
function starterText(pack: string): string {
  if (pack === DEFAULT_PACK)
    return "a first hello, a follow up and a quote message on each channel";
  const names = [...new Set(starterSetFor(pack).map((t) => withoutChannel(t.name).toLowerCase()))];
  if (names.length <= 3) return names.join(", ").replace(/, ([^,]*)$/, " and $1");
  return `${names.slice(0, 3).join(", ")} and more`;
}
