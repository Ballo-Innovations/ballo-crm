// campaigns module - the organisation's messaging rules: quiet hours, the daily limit, the days
// between messages to one person, the size of send that needs a manager, and template approval.
// Admins only. Role check -> zod parse -> withAudit.

import "server-only";

import { Role } from "@prisma/client";
import { z } from "zod";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { assertRole } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";

import type { CommsSettings } from "./service";

export type CommsRules = {
  quietStart: number;
  quietEnd: number;
  dailyLimit: number;
  capDays: number;
  approvalOver: number;
  templateApproval: boolean;
};

const hour = z.coerce.number().int().min(0, "0 to 23").max(23, "0 to 23");
export const commsRulesSchema = z.object({
  quietStart: hour,
  quietEnd: hour,
  dailyLimit: z.coerce.number().int().min(1, "At least 1").max(100000, "Up to 100,000"),
  capDays: z.coerce.number().int().min(0, "0 to 30").max(30, "0 to 30"),
  approvalOver: z.coerce.number().int().min(1, "At least 1").max(100000, "Up to 100,000"),
  templateApproval: z.preprocess((v) => v === true || v === "on" || v === "true", z.boolean()),
});

const SELECT = {
  commsQuietStart: true,
  commsQuietEnd: true,
  commsDailyLimit: true,
  commsCapDays: true,
  campaignApprovalOver: true,
  templateApproval: true,
} as const;

type Row = { [K in keyof typeof SELECT]: K extends "templateApproval" ? boolean : number };

function toRules(o: Row): CommsRules {
  return {
    quietStart: o.commsQuietStart,
    quietEnd: o.commsQuietEnd,
    dailyLimit: o.commsDailyLimit,
    capDays: o.commsCapDays,
    approvalOver: o.campaignApprovalOver,
    templateApproval: o.templateApproval,
  };
}

export async function getCommsRules(user: SessionUser): Promise<CommsRules> {
  assertRole(user, [Role.ADMIN]);
  const o = await tenantDb(user.organisationId).organisation.findFirstOrThrow({
    where: { id: user.organisationId },
    select: SELECT,
  });
  return toRules(o);
}

export async function saveCommsRules(user: SessionUser, raw: unknown): Promise<CommsRules> {
  assertRole(user, [Role.ADMIN]);
  const r = parseInput(commsRulesSchema, raw);
  const before = await getCommsRules(user);
  await withAudit(
    {
      actor: user,
      entity: "Organisation",
      entityId: user.organisationId,
      action: "UPDATE",
      before,
      after: r,
    },
    () =>
      tenantDb(user.organisationId).organisation.update({
        where: { id: user.organisationId },
        data: {
          commsQuietStart: r.quietStart,
          commsQuietEnd: r.quietEnd,
          commsDailyLimit: r.dailyLimit,
          commsCapDays: r.capDays,
          campaignApprovalOver: r.approvalOver,
          templateApproval: r.templateApproval,
        },
        select: { id: true },
      }),
  );
  return r;
}

/** The rules as the send path applies them, with the defaults for an organisation that never set them. */
export async function commsSettings(organisationId: string): Promise<CommsSettings> {
  const org = await tenantDb(organisationId).organisation.findFirst({
    where: { id: organisationId },
    select: {
      commsQuietStart: true,
      commsQuietEnd: true,
      commsDailyLimit: true,
      commsCapDays: true,
      campaignApprovalOver: true,
      timeZone: true,
    },
  });
  return {
    quietStart: org?.commsQuietStart ?? 19,
    quietEnd: org?.commsQuietEnd ?? 7,
    dailyLimit: org?.commsDailyLimit ?? 1000,
    capDays: org?.commsCapDays ?? 3,
    approvalOver: org?.campaignApprovalOver ?? 500,
    timeZone: org?.timeZone ?? "Africa/Lusaka",
  };
}
