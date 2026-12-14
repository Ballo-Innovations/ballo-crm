import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { InvoicesView } from "@/components/invoices/invoices-view";
import { SectionHeader } from "@/components/shell/section-header";
import { getSessionUser } from "@/lib/auth";
import { DEFAULT_CURRENCY } from "@/lib/money";
import { can } from "@/lib/rbac";
import {
  getInvoice,
  getInvoiceSources,
  getInvoicesView,
  parseInvoicesParams,
} from "@/modules/invoices/queries";

export const metadata: Metadata = { title: "Invoices" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/**
 * Invoices (E21-16): raised from an accepted quote, a signed contract or by hand; sent, paid by
 * mobile money or recorded by hand, chased when overdue. `?open=new` raises one, `?open=<id>`
 * shows one.
 */
export default async function InvoicesPage({ searchParams }: Props) {
  const raw = await searchParams;
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Finvoices");
  if (!can(user, "records.view")) forbidden();

  const openId = typeof raw.open === "string" && raw.open ? raw.open : null;
  const isRecord = openId && openId !== "new";
  const [view, open, sources] = await Promise.all([
    getInvoicesView(user, parseInvoicesParams(raw)),
    isRecord ? getInvoice(user, openId) : null,
    openId === "new" ? getInvoiceSources(user) : null,
  ]);

  return (
    <>
      <SectionHeader />
      <InvoicesView
        view={view}
        sources={sources}
        mobileMoney={view.currency === DEFAULT_CURRENCY}
        openId={openId}
        open={open ?? (isRecord ? "missing" : null)}
      />
    </>
  );
}
