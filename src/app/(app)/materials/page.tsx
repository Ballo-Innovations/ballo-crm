import { forbidden, redirect } from "next/navigation";

import { MaterialsLibrary } from "@/components/materials/materials-library";
import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { listMaterials } from "@/modules/materials/queries";

export const metadata = { title: "Proof material" };

/** /materials (E15-09): case studies, datasheets and presentations to send to buyers. */
export default async function MaterialsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fmaterials");
  if (!can(user, "records.view")) forbidden();
  const view = await listMaterials(user).catch(() => "error" as const);
  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">Proof material</h1>
      <MaterialsLibrary view={view} />
    </>
  );
}
