import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { PaymentsView } from "@/components/payments/payments-view";
import { SectionHeader } from "@/components/shell/section-header";
import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getPaymentsView, getPledge, parsePaymentsParams } from "@/modules/payments/queries";

export const metadata: Metadata = { title: "Payments" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/**
 * Payments (E21-15): what is expected (pledges, fees, anything recurring) and what has come in,
 * by mobile money or recorded by hand. `?open=new` adds one, `?open=pay` takes a payment,
 * `?open=<id>` shows one, `?account=<id>` is one account's statement.
 */
export default async function PaymentsPage({ searchParams }: Props) {
  const raw = await searchParams;
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fpayments");
  if (!can(user, "records.view")) forbidden();

  const openId = typeof raw.open === "string" && raw.open ? raw.open : null;
  const isRecord = openId && openId !== "new" && openId !== "pay";
  const [view, open] = await Promise.all([
    getPaymentsView(user, parsePaymentsParams(raw)),
    isRecord ? getPledge(user, openId) : null,
  ]);

  return (
    <>
      <SectionHeader />
      <PaymentsView view={view} openId={openId} open={open ?? (isRecord ? "missing" : null)} />
    </>
  );
}
