// templates module - the library's extra writes: approval, WhatsApp templates for Meta, a test
// email to yourself, and the campaign starter library. Role check -> zod parse -> withAudit.

import "server-only";

import { TemplateChannel } from "@prisma/client";
import { z } from "zod";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { assertRole } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { CAMPAIGN_PLAYS } from "@/modules/campaigns/service";
import { getIndustryView } from "@/modules/industry/queries";
import { createFetchHttpClient } from "@/modules/integrations/http";
import { prismaLogWriter } from "@/modules/integrations/log";
import { configFromEnv, getAdapter } from "@/modules/integrations/registry";
import { checkBalloAdsSettings, joinUrl } from "@/modules/integrations/service";
import type { HttpClient } from "@/modules/integrations/types";

import {
  TEMPLATE_APPROVERS,
  TEMPLATE_FIELDS,
  TEMPLATE_MANAGERS,
  type SavedTemplate,
} from "./queries";
import { playTitleIn, templateKey, testContext, testEmailFor } from "./service";
import { campaignTemplatesSchema, readDesign, templateIdSchema } from "./types";
import {
  parseTemplateList,
  toMetaTemplate,
  waNameFor,
  waProblems,
  WA_TEMPLATE_PATH,
} from "./whatsapp";

async function find(user: SessionUser, rawId: unknown): Promise<SavedTemplate> {
  const id = parseInput(templateIdSchema, rawId);
  const t = await tenantDb(user.organisationId).messageTemplate.findFirst({
    where: { id },
    select: TEMPLATE_FIELDS,
  });
  if (!t) throw new AppError("NOT_FOUND", "That template is not available.");
  return t;
}

/** A manager or admin approves or rejects a template waiting for approval. */
export async function decideTemplate(
  user: SessionUser,
  rawId: unknown,
  rawApprove: unknown,
): Promise<{ approval: string }> {
  assertRole(user, TEMPLATE_APPROVERS);
  const approve = parseInput(z.boolean(), rawApprove);
  const t = await find(user, rawId);
  const approval = approve ? "APPROVED" : "REJECTED";
  await withAudit(
    {
      actor: user,
      entity: "MessageTemplate",
      entityId: t.id,
      action: "UPDATE",
      before: { approval: t.approval },
      after: { approval },
    },
    () =>
      tenantDb(user.organisationId).messageTemplate.update({
        where: { id: t.id },
        data: { approval, approvedById: user.id, approvedAt: new Date() },
        select: { id: true },
      }),
  );
  return { approval };
}

export type WhatsAppDeps = { http?: HttpClient; mode?: "mock" | "live" };

function balloAds(deps: WhatsAppDeps) {
  const config = configFromEnv();
  const mode = deps.mode ?? (config.mode === "live" ? "live" : "mock");
  return { mode, config, http: deps.http ?? createFetchHttpClient() };
}

/**
 * Submits a WhatsApp template to Meta through BalloAds. It goes in Meta's shape with numbered
 * variables and examples; the status becomes PENDING until Meta decides. In test mode nothing
 * leaves the CRM and it is marked pending. A BalloAds account that cannot take templates yet
 * keeps it NOT_SUBMITTED with the reason.
 */
export async function submitWhatsAppTemplate(
  user: SessionUser,
  rawId: unknown,
  deps: WhatsAppDeps = {},
): Promise<{ status: string; message: string }> {
  assertRole(user, TEMPLATE_MANAGERS);
  const t = await find(user, rawId);
  if (t.channel !== TemplateChannel.WHATSAPP)
    throw new AppError("VALIDATION", "Only a WhatsApp template goes to Meta.");
  if (t.approval !== "APPROVED")
    throw new AppError("CONFLICT", "Approve the template in the CRM before sending it to Meta.");
  const input = {
    name: t.name,
    waName: t.waName,
    waCategory: t.waCategory,
    language: t.language,
    body: t.body,
    waHeader: t.waHeader,
    waFooter: t.waFooter,
    waButtons: Array.isArray(t.waButtons) ? (t.waButtons as never) : null,
  };
  const problems = waProblems(input);
  if (problems.length) throw new AppError("VALIDATION", problems.join(" "));
  const meta = toMetaTemplate(input);
  const db = tenantDb(user.organisationId);
  const { mode, config, http } = balloAds(deps);
  const log = prismaLogWriter(user.organisationId);

  let status: "PENDING" | "NOT_SUBMITTED" = "PENDING";
  let message = "Sent to Meta for review. It usually takes from a few minutes to a day.";
  if (mode === "live") {
    try {
      const { apiUrl, apiKey } = checkBalloAdsSettings(config.balloads);
      const res = await http({
        method: "POST",
        url: joinUrl(apiUrl, WA_TEMPLATE_PATH),
        headers: { "x-api-key": apiKey },
        body: meta,
        timeoutMs: config.timeoutMs,
      });
      await log({
        adapter: "WHATSAPP",
        direction: "OUT",
        status: res.status < 300 ? "OK" : "FAILED",
        payload: { op: "submitTemplate", name: meta.name, httpStatus: res.status },
      });
      if (res.status === 404 || res.status === 405) {
        status = "NOT_SUBMITTED";
        message =
          "BalloAds does not take WhatsApp template submissions yet. The template is saved here; it can be sent once BalloAds adds this.";
      } else if (res.status >= 300) {
        status = "NOT_SUBMITTED";
        const err =
          (res.body as { message?: unknown; error?: { message?: unknown } } | null) ?? null;
        message = `BalloAds refused it: ${String(err?.error?.message ?? err?.message ?? `HTTP ${res.status}`)}`;
      }
    } catch (err) {
      status = "NOT_SUBMITTED";
      message = `Could not reach BalloAds: ${(err as Error).message}`;
    }
  } else {
    message = "Test mode: marked as sent to Meta; nothing left the CRM.";
  }
  await withAudit(
    {
      actor: user,
      entity: "MessageTemplate",
      entityId: t.id,
      action: "UPDATE",
      before: { waStatus: t.waStatus },
      after: { waStatus: status, waName: meta.name },
    },
    () =>
      db.messageTemplate.update({
        where: { id: t.id },
        data: {
          waStatus: status,
          waName: meta.name,
          waReason: status === "NOT_SUBMITTED" ? message : null,
          waSubmittedAt: status === "PENDING" ? new Date() : null,
        },
        select: { id: true },
      }),
  );
  return { status, message };
}

/** Reads Meta's decisions back through BalloAds and updates every submitted template. */
export async function refreshWhatsAppStatuses(
  user: SessionUser,
  deps: WhatsAppDeps = {},
): Promise<{ updated: number; message: string }> {
  assertRole(user, TEMPLATE_MANAGERS);
  const db = tenantDb(user.organisationId);
  const pending = await db.messageTemplate.findMany({
    where: { channel: TemplateChannel.WHATSAPP, waStatus: "PENDING", waName: { not: null } },
    select: { id: true, waName: true },
  });
  if (!pending.length) return { updated: 0, message: "Nothing is waiting for Meta." };
  const { mode, config, http } = balloAds(deps);
  if (mode !== "live")
    return {
      updated: 0,
      message: "Test mode: Meta's decisions only come back with the live BalloAds key.",
    };
  const { apiUrl, apiKey } = checkBalloAdsSettings(config.balloads);
  const res = await http({
    method: "GET",
    url: joinUrl(apiUrl, WA_TEMPLATE_PATH),
    headers: { "x-api-key": apiKey },
    timeoutMs: config.timeoutMs,
  });
  if (res.status >= 300)
    return { updated: 0, message: `BalloAds could not list templates (HTTP ${res.status}).` };
  const byName = new Map(parseTemplateList(res.body).map((s) => [s.name, s]));
  let updated = 0;
  for (const t of pending) {
    const s = byName.get(t.waName ?? "");
    if (!s || s.status === "PENDING") continue;
    await db.messageTemplate.update({
      where: { id: t.id },
      data: { waStatus: s.status, waReason: s.reason },
    });
    updated++;
  }
  return {
    updated,
    message: updated ? `${updated} updated from Meta.` : "No decisions from Meta yet.",
  };
}

/** Sends the email template to the signed-in user, with example values, to see it in a mailbox. */
export async function sendTestEmail(user: SessionUser, rawId: unknown): Promise<{ to: string }> {
  assertRole(user, TEMPLATE_MANAGERS);
  const t = await find(user, rawId);
  if (t.channel !== TemplateChannel.EMAIL)
    throw new AppError("VALIDATION", "Only an email template can be test-sent.");
  // A designed email goes as HTML too, its blocks filled in first; the text part stays.
  const mail = testEmailFor({ ...t, design: readDesign(t.design) }, testContext(user.name));
  const res = await getAdapter("email", { organisationId: user.organisationId }).send({
    to: user.email,
    ...mail,
  });
  if (!res.ok) throw new AppError("INTERNAL", res.error.message || "The test email did not send.");
  return { to: user.email };
}

/**
 * The campaign starter library: the picked campaign plays' messages on the picked channels, as
 * templates tagged with the play and named after it in the organisation's words. Each is added
 * once (matched by channel and name, older "Title (SMS)" names included). Returns how many were
 * added.
 */
export async function addCampaignTemplates(user: SessionUser, raw: unknown): Promise<number> {
  assertRole(user, TEMPLATE_MANAGERS);
  const want = parseInput(campaignTemplatesSchema, raw);
  const plays = CAMPAIGN_PLAYS.filter((p) => want.keys.includes(p.key));
  if (!plays.length) {
    throw new AppError("VALIDATION", "Pick at least one campaign.", {
      keys: "Pick at least one campaign.",
    });
  }
  const db = tenantDb(user.organisationId);
  const { vocabulary } = await getIndustryView(user.organisationId);
  const have = new Set(
    (await db.messageTemplate.findMany({ select: { name: true, channel: true } })).map((t) =>
      templateKey(t.channel, t.name),
    ),
  );
  const CH = {
    sms: TemplateChannel.SMS,
    email: TemplateChannel.EMAIL,
    whatsapp: TemplateChannel.WHATSAPP,
  } as const;
  let added = 0;
  for (const play of plays) {
    for (const ch of ["sms", "email", "whatsapp"] as const) {
      if (!want.channels.includes(CH[ch])) continue;
      const name = playTitleIn(play.title, vocabulary).slice(0, 80);
      const keys = [templateKey(CH[ch], name), templateKey(CH[ch], play.title)];
      if (keys.some((k) => have.has(k))) continue;
      keys.forEach((k) => have.add(k));
      const m = play.messages[ch];
      await withAudit(
        {
          actor: user,
          entity: "MessageTemplate",
          entityId: (r: { id: string }) => r.id,
          action: "CREATE",
          after: { name, purpose: play.key },
        },
        () =>
          db.messageTemplate.create({
            data: {
              name,
              channel: CH[ch],
              subject: ch === "sms" ? null : m.subject,
              body: m.body,
              purpose: play.key,
              createdById: user.id,
              ...(ch === "whatsapp"
                ? {
                    waName: waNameFor(play.key),
                    waCategory: play.goal === "renew" ? "UTILITY" : "MARKETING",
                  }
                : {}),
            },
            select: { id: true },
          }),
      );
      added++;
    }
  }
  return added;
}
