import { SectionHeader } from "@/components/shell/section-header";
import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { listCampaigns, teamStats } from "@/modules/campaigns/queries";
import { listSequences } from "@/modules/campaigns/sequences";
import { tenantDb } from "@/lib/tenant-db";
import { getStageConfig } from "@/modules/pipeline/queries";
import { listTemplates } from "@/modules/templates/queries";

import { CampaignsView } from "./campaigns-view";

export const metadata: Metadata = { title: "Campaigns" };

/**
 * Campaigns (Communications): every campaign with what happened (sent, delivered, replied,
 * deals moved), approvals for big sends, A/B results, the team's reply rates, and the follow-up
 * sequences. New campaigns start from New message on the Messages tab.
 */
export default async function CampaignsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fcampaigns");
  if (!can(user, "engagement.log")) forbidden();
  const manager = user.role === "ADMIN" || user.role === "MANAGER";
  const [campaigns, team, sequences, templates, stages] = await Promise.all([
    listCampaigns(user),
    teamStats(user),
    listSequences(user),
    listTemplates(user).catch(() => []),
    getStageConfig(tenantDb(user.organisationId)).catch(() => []),
  ]);
  return (
    <>
      <SectionHeader />
      <CampaignsView
        campaigns={campaigns}
        team={team}
        sequences={sequences}
        templates={templates
          .filter((t) => t.active)
          .map((t) => ({ id: t.id, name: t.name, channel: t.channel }))}
        stages={stages.map((s) => ({ key: String(s.stage), name: s.name }))}
        manager={manager}
      />
    </>
  );
}
