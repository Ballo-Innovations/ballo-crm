import "server-only";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { parseInput } from "@/lib/validation";
import { createFetchHttpClient } from "@/modules/integrations/http";
import { toJson } from "@/modules/integrations/log";
import { checkBalloAdsSettings, joinUrl } from "@/modules/integrations/service";
import type { AppEnvName, HttpClient, HttpResponse } from "@/modules/integrations/types";
import { acceptedWebhookSecrets } from "@/modules/integrations/webhook-secrets/queries";

import {
  failureMessage,
  numberHealth,
  readSignupConfig,
  readWorkspaceNumber,
  workspaceWebhookUrl,
  type SignupConfig,
  type WorkspaceNumber,
} from "./service";
import { completeSignupSchema, type CompleteSignupResult, type WhatsAppView } from "./types";

export const WHATSAPP_LOG_ADAPTER = "WHATSAPP";

/** BalloAds' workspace WhatsApp endpoints (it holds the Meta app and every number's token). */
const PATHS = {
  config: "/v1/messaging/whatsapp/workspaces/embedded-signup/config",
  workspace: (id: string) => `/v1/messaging/whatsapp/workspaces/${encodeURIComponent(id)}`,
};

export type WhatsAppConfig = {
  mode: "mock" | "live";
  balloads: { appEnv: AppEnvName; apiUrl?: string; apiKey?: string; allowLive?: boolean };
  /** The app's public address, for the webhook BalloAds forwards replies to. */
  appUrl: string;
  timeoutMs?: number;
};

export function whatsappConfig(): WhatsAppConfig {
  const env = getEnv();
  return {
    mode: env.INTEGRATION_MODE,
    balloads: {
      appEnv: env.APP_ENV,
      apiUrl: env.BALLOADS_WHATSAPP_API_URL ?? env.BALLOADS_API_URL,
      apiKey: env.BALLOADS_WHATSAPP_API_KEY ?? env.BALLOADS_API_KEY,
      allowLive: env.BALLOADS_ALLOW_LIVE === "true",
    },
    appUrl: env.NEXTAUTH_URL.replace(/\/+$/, ""),
  };
}

export type WhatsAppDeps = {
  config?: WhatsAppConfig;
  http?: HttpClient;
  now?: Date;
  /** Tests: the secret BalloAds signs forwarded replies with, instead of reading it. */
  webhookSecret?: string;
};

function log(organisationId: string, status: "OK" | "FAILED", payload: Record<string, unknown>) {
  return tenantDb(organisationId)
    .integrationLog.create({
      data: { adapter: WHATSAPP_LOG_ADAPTER, direction: "OUT", status, payload: toJson(payload) },
    })
    .catch(() => undefined);
}

/** One call to BalloAds with the CRM's API key. Network failures become a person-readable error. */
async function balloads(
  config: WhatsAppConfig,
  http: HttpClient,
  method: "GET" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
): Promise<HttpResponse> {
  let target: { apiUrl: string; apiKey: string };
  try {
    target = checkBalloAdsSettings({ ...config.balloads });
  } catch {
    throw new AppError("VALIDATION", "BalloAds isn't set up on this server.");
  }
  const { apiUrl, apiKey } = target;
  try {
    return await http({
      method,
      url: joinUrl(apiUrl, path),
      headers: { "x-api-key": apiKey },
      ...(body === undefined ? {} : { body }),
      timeoutMs: config.timeoutMs ?? 30_000,
    });
  } catch {
    throw new AppError("INTERNAL", "Couldn't reach BalloAds. Try again in a moment.");
  }
}

const ok = (res: HttpResponse) => res.status >= 200 && res.status < 300;

/** BalloAds' Embedded Signup settings; null when it is off or cannot be reached. */
async function signupConfig(
  config: WhatsAppConfig,
  http: HttpClient,
): Promise<SignupConfig | null> {
  if (config.mode === "mock")
    return {
      appId: "mock-app",
      configId: "mock-config",
      graphVersion: "v22.0",
      sessionInfoVersion: "3",
    };
  try {
    const res = await balloads(config, http, "GET", PATHS.config);
    return ok(res) ? readSignupConfig(res.body) : null;
  } catch {
    return null;
  }
}

/** Settings, WhatsApp: the workspace's own number, if any, and whether one can be connected. */
export async function getWhatsAppView(
  user: SessionUser,
  deps: WhatsAppDeps = {},
): Promise<WhatsAppView> {
  assertCan(user, "admin.manage");
  const config = deps.config ?? whatsappConfig();
  const http = deps.http ?? createFetchHttpClient();
  const now = deps.now ?? new Date();
  const [signup, rows] = await Promise.all([
    signupConfig(config, http),
    tenantDb(user.organisationId).channelConnection.findMany({
      where: { provider: "WHATSAPP" },
      select: {
        id: true,
        externalAccountId: true,
        phoneNumberId: true,
        displayPhoneNumber: true,
        verifiedName: true,
        tokenExpiresAt: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: "desc" },
    }),
  ]);
  const sender = rows.find((r) => r.phoneNumberId);
  return {
    available: !!signup,
    signup: signup ? { ...signup, mock: config.mode === "mock" } : null,
    number: sender
      ? {
          id: sender.id,
          displayPhoneNumber: sender.displayPhoneNumber,
          verifiedName: sender.verifiedName,
          businessAccountId: sender.externalAccountId,
          phoneNumberId: sender.phoneNumberId!,
          connectedAt: sender.updatedAt,
          tokenExpiresAt: sender.tokenExpiresAt,
          health: numberHealth(sender.tokenExpiresAt, now),
        }
      : null,
    leadCaptureOnly: rows.filter((r) => !r.phoneNumberId).length,
  };
}

/**
 * Finishes Embedded Signup (ADMIN only): BalloAds swaps Meta's code for a long-lived token,
 * subscribes the business account to webhooks, registers the number and keeps its token. It
 * forwards replies and receipts to this workspace's BalloAds webhook, signed with the workspace's
 * secret. Here we keep the number (no token) so Settings can show it. Audited.
 */
export async function completeWhatsAppSignup(
  actor: SessionUser,
  raw: unknown,
  deps: WhatsAppDeps = {},
): Promise<CompleteSignupResult> {
  assertCan(actor, "admin.manage");
  const input = parseInput(completeSignupSchema, raw);
  const config = deps.config ?? whatsappConfig();
  const http = deps.http ?? createFetchHttpClient();
  const organisationId = actor.organisationId;

  // A business account belongs to one workspace only (a platform lookup).
  const where = {
    provider_externalAccountId: { provider: "WHATSAPP" as const, externalAccountId: input.wabaId },
  };
  const owner = await db.channelConnection.findUnique({ where, select: { organisationId: true } });
  if (owner && owner.organisationId !== organisationId)
    throw new AppError(
      "CONFLICT",
      "That WhatsApp Business account is connected to another workspace. Disconnect it there first.",
    );

  const org = await db.organisation.findUniqueOrThrow({
    where: { id: organisationId },
    select: { slug: true, name: true },
  });

  let number: WorkspaceNumber;
  if (config.mode === "mock") {
    number = {
      phoneNumberId: input.phoneNumberId,
      businessAccountId: input.wabaId,
      displayPhoneNumber: "+260 97 000 0000",
      verifiedName: org.name,
      tokenExpiresAt: null,
      phoneRegistered: true,
    };
  } else {
    const secret =
      deps.webhookSecret ?? (await acceptedWebhookSecrets(organisationId, "BALLOADS"))[0];
    if (!secret)
      throw new AppError(
        "VALIDATION",
        "Make this workspace's BalloAds webhook secret first (Settings > Integrations), so replies can come back.",
      );
    const res = await balloads(config, http, "PUT", PATHS.workspace(organisationId), {
      code: input.code,
      wabaId: input.wabaId,
      phoneNumberId: input.phoneNumberId,
      ...(input.businessId ? { businessId: input.businessId } : {}),
      webhookUrl: workspaceWebhookUrl(config.appUrl, org.slug),
      webhookSecret: secret,
    });
    const read = ok(res) ? readWorkspaceNumber(res.body) : null;
    if (!read) {
      const message =
        res.status === 404
          ? "Connecting a WhatsApp number isn't switched on at BalloAds yet."
          : failureMessage(res.body, "BalloAds couldn't connect the number. Try again.");
      await log(organisationId, "FAILED", { op: "connect", status: res.status, error: message });
      throw new AppError(res.status === 409 ? "CONFLICT" : "VALIDATION", message);
    }
    number = read;
  }

  const data = {
    label: number.verifiedName ?? number.displayPhoneNumber,
    // BalloAds keeps the token; none is stored here.
    token: null,
    tokenExpiresAt: number.tokenExpiresAt,
    status: "CONNECTED" as const,
    phoneNumberId: number.phoneNumberId,
    displayPhoneNumber: number.displayPhoneNumber,
    verifiedName: number.verifiedName,
    connectedById: actor.id,
  };
  const tdb = tenantDb(organisationId);
  await withAudit(
    {
      actor,
      entity: "ChannelConnection",
      entityId: (c: { id: string }) => c.id,
      action: owner ? "UPDATE" : "CREATE",
      after: (c: { externalAccountId: string; displayPhoneNumber: string | null }) => ({
        provider: "WHATSAPP",
        externalAccountId: c.externalAccountId,
        displayPhoneNumber: c.displayPhoneNumber,
        via: "BALLOADS_EMBEDDED_SIGNUP",
      }),
    },
    () =>
      owner
        ? tdb.channelConnection.update({ where, data })
        : tdb.channelConnection.create({
            data: { provider: "WHATSAPP", externalAccountId: input.wabaId, ...data },
          }),
  );
  // One sending number per workspace: BalloAds replaced it, so an older row stops showing as one.
  await tdb.channelConnection.updateMany({
    where: {
      provider: "WHATSAPP",
      externalAccountId: { not: input.wabaId },
      phoneNumberId: { not: null },
    },
    data: { phoneNumberId: null, displayPhoneNumber: null, verifiedName: null },
  });
  await log(organisationId, "OK", {
    op: "connect",
    summary: `WhatsApp number ${number.displayPhoneNumber ?? number.phoneNumberId} connected`,
  });
  return { phoneRegistered: number.phoneRegistered, displayPhoneNumber: number.displayPhoneNumber };
}

/**
 * Disconnects the workspace's own number (ADMIN only): BalloAds deletes its token and stops
 * sending from it; WhatsApp goes from the shared number again. Audited.
 */
export async function disconnectWhatsAppNumber(
  actor: SessionUser,
  deps: WhatsAppDeps = {},
): Promise<void> {
  assertCan(actor, "admin.manage");
  const config = deps.config ?? whatsappConfig();
  const http = deps.http ?? createFetchHttpClient();
  const organisationId = actor.organisationId;
  const tdb = tenantDb(organisationId);
  const row = await tdb.channelConnection.findFirst({
    where: { provider: "WHATSAPP", phoneNumberId: { not: null } },
    select: { id: true, externalAccountId: true, displayPhoneNumber: true, token: true },
  });
  if (!row) throw new AppError("NOT_FOUND", "There's no WhatsApp number to disconnect.");
  if (config.mode === "live") {
    const res = await balloads(config, http, "DELETE", PATHS.workspace(organisationId));
    // Already gone at BalloAds is fine: it is disconnected either way.
    if (!ok(res) && res.status !== 404) {
      const message = failureMessage(
        res.body,
        "BalloAds couldn't disconnect the number. Try again.",
      );
      await log(organisationId, "FAILED", { op: "disconnect", status: res.status, error: message });
      throw new AppError("VALIDATION", message);
    }
  }
  await withAudit(
    {
      actor,
      entity: "ChannelConnection",
      entityId: row.id,
      action: "UPDATE",
      before: { displayPhoneNumber: row.displayPhoneNumber },
      after: { displayPhoneNumber: null, via: "BALLOADS_EMBEDDED_SIGNUP", disconnected: true },
    },
    () =>
      // A business account connected for lead capture keeps that; without a token it is only
      // this number, so it goes.
      row.token
        ? tdb.channelConnection.update({
            where: { id: row.id },
            data: { phoneNumberId: null, displayPhoneNumber: null, verifiedName: null },
          })
        : tdb.channelConnection.delete({ where: { id: row.id } }),
  );
  await log(organisationId, "OK", { op: "disconnect", summary: "WhatsApp number disconnected" });
}

/** Whether the workspace sends WhatsApp from its own number (the bot answers only there). */
export async function hasOwnWhatsAppNumber(organisationId: string): Promise<boolean> {
  return !!(await tenantDb(organisationId).channelConnection.findFirst({
    where: { provider: "WHATSAPP", phoneNumberId: { not: null } },
    select: { id: true },
  }));
}
