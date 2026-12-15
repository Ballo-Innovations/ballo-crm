import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, redirect } from "next/navigation";

import { EmptyState } from "@/components/shared/page-states";
import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getTemplate } from "@/modules/contracts/queries";

import { TemplateStudio } from "./template-studio";

export const metadata: Metadata = { title: "Contract template" };

/**
 * The template studio (design T1): a template as a sheet you type on, with its fields and
 * versions beside it. `/contracts/templates/new` starts a new one. Admins only.
 */
export default async function TemplateRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getSessionUser();
  if (!user) redirect(`/login?callbackUrl=${encodeURIComponent(`/contracts/templates/${id}`)}`);
  if (!can(user, "admin.manage")) forbidden();
  const template = id === "new" ? null : await getTemplate(user, id);
  if (id !== "new" && !template) {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <EmptyState
          title="Template not available"
          text="It may have been removed. Your other templates are still here."
          actions={
            <Link
              href="/contracts/templates"
              className="bg-ink text-shell inline-flex h-11 items-center rounded-full px-5 text-sm font-semibold"
            >
              Back to templates
            </Link>
          }
        />
      </section>
    );
  }
  return <TemplateStudio key={template?.id ?? "new"} template={template} />;
}
