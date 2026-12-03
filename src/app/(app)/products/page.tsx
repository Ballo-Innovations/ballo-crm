import { redirect } from "next/navigation";

import { ProductSheets } from "@/components/knowledge/product-sheets";
import { getSessionUser } from "@/lib/auth";
import { listSheets } from "@/modules/knowledge/queries";

export const metadata = { title: "Product sheets" };

/**
 * /products (E15-02): every product's sheet, what it is, who it is for and its common questions,
 * searchable. Everyone reads; admins and managers write. A sheet opens in the right drawer.
 */
export default async function ProductsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fproducts");
  const view = await listSheets(user).catch(() => "error" as const);
  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">Product sheets</h1>
      <ProductSheets view={view} />
    </>
  );
}
