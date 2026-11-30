import { redirect } from "next/navigation";

/**
 * `/abm` is a shortcut: ABM lives as a tab in Accounts (design system, "Layout"), so this sends
 * the user there with any query kept. The Accounts page enforces the role check (403).
 */
export default async function AbmRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    if (key === "tab" || value === undefined) continue;
    for (const v of Array.isArray(value) ? value : [value]) query.append(key, v);
  }
  query.set("tab", "abm");
  redirect(`/accounts?${query.toString()}`);
}
