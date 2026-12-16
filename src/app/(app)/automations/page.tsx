import Link from "next/link";
import { forbidden, redirect } from "next/navigation";

import { AutomationsManager } from "@/components/automation/automations-manager";
import { getSessionUser } from "@/lib/auth";
import {
  getRuleOptions,
  getRulePresets,
  listRules,
  RULE_MANAGERS,
} from "@/modules/automation/queries";

export const metadata = { title: "Automations" };

/**
 * /automations (E14-05): managers and admins build "when this happens, do that" rules.
 * Admins also reach it from Settings; managers have no Settings, so it has its own page.
 */
export default async function AutomationsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fautomations");
  if (!RULE_MANAGERS.includes(user.role)) forbidden();
  const [rules, options, presets] = await Promise.all([
    listRules(user).catch(() => "error" as const),
    getRuleOptions(user).catch(() => ({ owners: [], templates: [] })),
    // Page review: ready-made rules for the organisation's pack, in its words.
    getRulePresets(user).catch(() => []),
  ]);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="text-[26px] font-bold tracking-tight">Automations</h1>
        <Link href="/templates" className="text-mute hover:text-ink text-sm underline">
          Message templates
        </Link>
      </div>
      <AutomationsManager rules={rules} options={options} presets={presets} />
    </>
  );
}
