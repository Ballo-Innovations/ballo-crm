import Link from "next/link";
import { redirect } from "next/navigation";

import { ProductSheets } from "@/components/knowledge/product-sheets";
import { DiscountLimits } from "@/components/quotes/discount-limits";
import { SectionHeader } from "@/components/shell/section-header";
import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import { listProducts } from "@/modules/cims/queries";
import { getIndustryView } from "@/modules/industry/queries";
import { listSheets } from "@/modules/knowledge/queries";
import { getDiscountLimits } from "@/modules/quotes/queries";

import { ProductsTab } from "./catalogue";

export const metadata = { title: "Products" };

/**
 * Products, a tab of Accounts: every product's sheet (E15-02, everyone reads; admins and
 * managers write) and, for admins, the catalogue with list prices and discount limits, moved
 * here from Settings. `?view=catalogue` opens the catalogue.
 */
export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fproducts");
  const admin = can(user, "admin.manage");
  const view = admin && (await searchParams).view === "catalogue" ? "catalogue" : "sheets";
  const industry = await getIndustryView(user.organisationId);
  const quotesOn = !industry.disabledFeatures.includes("quotes");

  return (
    <>
      <SectionHeader />
      {admin && (
        <nav aria-label="Products views" className="bg-soft flex gap-1 self-start rounded-full p-1">
          {(
            [
              ["sheets", "Sheets", "/products"],
              ["catalogue", "Catalogue and prices", "/products?view=catalogue"],
            ] as const
          ).map(([key, label, href]) => (
            <Link
              key={key}
              href={href}
              aria-current={view === key ? "page" : undefined}
              className={cn(
                "rounded-full px-4 py-2 text-sm font-semibold whitespace-nowrap",
                view === key ? "bg-card shadow-sm" : "hover:bg-card/60",
              )}
            >
              {label}
            </Link>
          ))}
        </nav>
      )}
      {view === "catalogue" ? (
        <>
          <ProductsTab products={await listProducts(user).catch(() => "error" as const)} />
          {quotesOn && (
            <DiscountLimits limits={await getDiscountLimits(user).catch(() => "error" as const)} />
          )}
        </>
      ) : (
        <ProductSheets view={await listSheets(user).catch(() => "error" as const)} />
      )}
    </>
  );
}
