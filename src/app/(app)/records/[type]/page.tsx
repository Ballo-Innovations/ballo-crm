import { PageSettings } from "@/app/(app)/settings/page-settings";
import type { Metadata } from "next";
import { forbidden, notFound, redirect } from "next/navigation";

import { SectionHeader } from "@/components/shell/section-header";
import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import {
  getRecord,
  getRecordType,
  getRecordTypesNav,
  listRecords,
} from "@/modules/recordtypes/queries";
import { parseRecordFilter, typeHref } from "@/modules/recordtypes/service";

import { RecordsList } from "./records-list";

type Props = {
  params: Promise<{ type: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const user = await getSessionUser();
  const { type } = await params;
  const found = user
    ? (await getRecordTypesNav(user.organisationId)).find((t) => t.key === type)
    : null;
  return { title: found?.nameMany ?? "Records" };
}

/**
 * One of the organisation's own record types (E22-03): its records with search, filters and
 * pages. `?open=new` adds one, `?open=<id>` shows it. A type the organisation does not have,
 * or has archived, is not found.
 */
export default async function RecordTypePage({ params, searchParams }: Props) {
  const [{ type: typeKey }, raw] = await Promise.all([params, searchParams]);
  const user = await getSessionUser();
  if (!user) redirect(`/login?callbackUrl=${encodeURIComponent(typeHref(typeKey))}`);
  if (!can(user, "records.view")) forbidden();
  const type = await getRecordType(user, typeKey);
  if (!type) notFound();

  const openId = typeof raw.open === "string" && raw.open ? raw.open : null;
  const [view, open] = await Promise.all([
    listRecords(user, typeKey, {
      q: typeof raw.q === "string" ? raw.q : "",
      page: Number(typeof raw.page === "string" ? raw.page : 1),
      filter: parseRecordFilter(raw, type.fields),
    }),
    openId && openId !== "new" ? getRecord(user, openId) : null,
  ]);
  if (!view) notFound();

  return (
    <>
      <SectionHeader actions={<PageSettings user={user} page="/records" raw={raw} />} />
      <RecordsList
        view={view}
        openId={openId}
        open={
          open && open.type.id === view.type.id
            ? open.record
            : openId && openId !== "new"
              ? "missing"
              : null
        }
      />
    </>
  );
}
