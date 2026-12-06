import { requireFeature } from "@/modules/industry/guard";

/** E20-06: these pages answer not found while the organisation has key accounts switched off. */
export default async function Layout({ children }: { children: React.ReactNode }) {
  await requireFeature("keyAccounts");
  return children;
}
