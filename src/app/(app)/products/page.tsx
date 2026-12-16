import Link from "next/link";
import { redirect } from "next/navigation";

import { KnowledgeGaps } from "@/components/answers/knowledge-gaps";
import { ProductSheets } from "@/components/knowledge/product-sheets";
import { DiscountLimits } from "@/components/quotes/discount-limits";
import { SectionHeader } from "@/components/shell/section-header";
import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import { countOpenGaps, listGaps } from "@/modules/answers/queries";
import { GAP_EDITORS } from "@/modules/answers/types";
import { listProducts } from "@/modules/cims/queries";
import { getIndustryView } from "@/modules/industry/queries";
import { word } from "@/modules/industry/service";
import { listSheets } from "@/modules/knowledge/queries";
import { catalogueIntro, sheetsIntro } from "@/modules/knowledge/service";
import { getDiscountLimits } from "@/modules/quotes/queries";

import { ProductsTab } from "./catalogue";

export const metadata = { title: "Products" };

/**
 * Products, a tab of Accounts: every product's sheet (E15-02, everyone reads; admins and
 * managers write) and, for admins, the catalogue with list prices and discount limits, moved
 * here from Settings. `?view=catalogue` opens the catalogue. Admins and managers also get the
 * questions Brutus could not answer from the knowledge base (E16-02), `?view=questions`.
 */
export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fproducts");
  const admin = can(user, "admin.manage");
  const editor = GAP_EDITORS.includes(user.role);
  const asked = (await searchParams).view;
  const view =
    admin && asked === "catalogue"
      ? "catalogue"
      : editor && asked === "questions"
        ? "questions"
        : "sheets";
  const waiting = editor ? await countOpenGaps(user).catch(() => 0) : 0;
  const views = [
    ["sheets", "Sheets", "/products"],
    ...(admin
      ? ([["catalogue", "Catalogue and prices", "/products?view=catalogue"]] as const)
      : []),
    ...(editor
      ? ([
          [
            "questions",
            waiting > 0 ? `Unanswered questions (${waiting})` : "Unanswered questions",
            "/products?view=questions",
          ],
        ] as const)
      : []),
  ] as const;
  const industry = await getIndustryView(user.organisationId);
  const quotesOn = !industry.disabledFeatures.includes("quotes");
  // Page review: one line saying what this view holds next to the other one.
  const one = word(industry.vocabulary, "product", { lower: true });
  const intro =
    view === "sheets"
      ? sheetsIntro(one, admin)
      : view === "catalogue"
        ? catalogueIntro(one, quotesOn)
        : null;

  return (
    <>
      <SectionHeader />
      {views.length > 1 && (
        <nav
          aria-label={`${word(industry.vocabulary, "product", { plural: true })} views`}
          className="bg-soft flex max-w-full shrink-0 gap-1 self-start overflow-x-auto rounded-full p-1"
        >
          {views.map(([key, label, href]) => (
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
      {intro && (
        <p className="text-mute max-w-[760px] text-sm leading-relaxed" data-products-intro>
          {intro}
        </p>
      )}
      {view === "catalogue" ? (
        <>
          <ProductsTab products={await listProducts(user).catch(() => "error" as const)} />
          {quotesOn && (
            <DiscountLimits limits={await getDiscountLimits(user).catch(() => "error" as const)} />
          )}
        </>
      ) : view === "questions" ? (
        <KnowledgeGaps view={await listGaps(user).catch(() => "error" as const)} />
      ) : (
        <ProductSheets view={await listSheets(user).catch(() => "error" as const)} />
      )}
    </>
  );
}
