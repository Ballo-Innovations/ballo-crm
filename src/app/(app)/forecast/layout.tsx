import { requireFeature } from "@/modules/industry/guard";

/** E20-06: these pages answer not found while the organisation has the forecast switched off. */
export default async function Layout({ children }: { children: React.ReactNode }) {
  await requireFeature("forecast");
  return children;
}
