import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { PageSettings } from "@/app/(app)/settings/page-settings";
import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { listCampaigns, teamStats } from "@/modules/campaigns/queries";
import { listSequences } from "@/modules/campaigns/sequences";
import { monthOf, monthRange, parseMonth } from "@/modules/campaigns/service";
import { commsSettings } from "@/modules/campaigns/settings";
import { getStageConfig } from "@/modules/pipeline/queries";
import { listTemplates } from "@/modules/templates/queries";

import { CampaignsView } from "./campaigns-view";

export const metadata: Metadata = { title: "Campaigns" };

/**
 * Campaigns (Communications): every campaign by where it stands, as a list grouped by status
 * with each one's funnel, or as a month calendar (`?layout=calendar&month=2026-12`); the one
 * open in the detail modal is `?open=`. The follow-up sequences and the team's reply rates are
 * kept on their tabs. New campaign opens the composer on this page.
 */
export default async function CampaignsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fcampaigns");
  if (!can(user, "engagement.log")) forbidden();
  const raw = await searchParams;
  const manager = user.role === "ADMIN" || user.role === "MANAGER";
  const now = new Date();
  const rules = await commsSettings(user.organisationId);
  const month = parseMonth(raw.month) ?? monthOf(now, rules.timeZone);
  const calendar = raw.layout === "calendar";
  const [campaigns, team, sequences, templates, stages] = await Promise.all([
    listCampaigns(user, calendar ? { month: monthRange(month, rules.timeZone) } : {}, now),
    teamStats(user),
    listSequences(user),
    listTemplates(user).catch(() => []),
    getStageConfig(tenantDb(user.organisationId)).catch(() => []),
  ]);
  return (
    <CampaignsView
      campaigns={campaigns}
      month={month}
      now={now}
      rules={rules}
      userId={user.id}
      manager={manager}
      admin={can(user, "admin.manage")}
      team={team}
      sequences={sequences}
      templates={templates
        .filter((t) => t.active)
        .map((t) => ({ id: t.id, name: t.name, channel: t.channel }))}
      stages={stages.map((s) => ({ key: String(s.stage), name: s.name }))}
      settings={<PageSettings user={user} page="/campaigns" raw={raw} />}
    />
  );
}
