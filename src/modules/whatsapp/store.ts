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
import { toFailure } from "@/modules/integrations/service";
import type { HttpClient, HttpResponse } from "@/modules/integrations/types";
import {
  disconnectChannel,
  openToken,
  sealToken,
  type ChannelDeps,
} from "@/modules/leadgen/channels/store";

import {
  graphVersionOf,
  isAlreadyRegistered,
  metaFailureMessage,
  numberHealth,
  signupAvailable,
  twoStepPin,
} from "./service";
import { completeSignupSchema, type CompleteSignupResult, type WhatsAppView } from "./types";

const DEFAULT_GRAPH_URL = "https://graph.facebook.com/v21.0";
export const WHATSAPP_LOG_ADAPTER = "WHATSAPP";

export type WhatsAppConfig = {
  mode: "mock" | "live";
  appId?: string;
  appSecret?: string;
  configId?: string;
  graphUrl: string;
  /** LEADGEN_ENCRYPTION_KEY, which seals every channel token. */
  key?: string;
};

export function whatsappConfig(): WhatsAppConfig {
  const env = getEnv();
  return {
    mode: env.INTEGRATION_MODE,
    appId: env.META_APP_ID,
    appSecret: env.META_APP_SECRET,
    configId: env.META_WHATSAPP_CONFIG_ID,
    graphUrl: (env.META_GRAPH_URL ?? DEFAULT_GRAPH_URL).replace(/\/+$/, ""),
    key: env.LEADGEN_ENCRYPTION_KEY,
  };
}

export type WhatsAppDeps = {
  config?: WhatsAppConfig;
  http?: HttpClient;
  now?: Date;
  random?: () => number;
};

function log(organisationId: string, status: "OK" | "FAILED", payload: Record<string, unknown>) {
  return tenantDb(organisationId)
    .integrationLog.create({
      data: { adapter: WHATSAPP_LOG_ADAPTER, direction: "OUT", status, payload: toJson(payload) },
    })
    .catch(() => undefined);
}

/** Settings, WhatsApp: the organisation's own number, if any, and whether one can be connected. */
export async function getWhatsAppView(
  user: SessionUser,
  deps: WhatsAppDeps = {},
): Promise<WhatsAppView> {
  assertCan(user, "admin.manage");
  const config = deps.config ?? whatsappConfig();
  const now = deps.now ?? new Date();
  const available = signupAvailable(config);
  const rows = await tenantDb(user.organisationId).channelConnection.findMany({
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
  });
  const sender = rows.find((r) => r.phoneNumberId);
  return {
    available,
    signup: available
      ? {
          appId: config.appId ?? "mock-app",
          configId: config.configId ?? "mock-config",
          graphVersion: graphVersionOf(config.graphUrl),
          mock: config.mode === "mock",
        }
      : null,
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

function ok(res: HttpResponse, what: string): Record<string, unknown> {
  if (res.status >= 200 && res.status < 300) return (res.body ?? {}) as Record<string, unknown>;
  throw new AppError("VALIDATION", `${what}: ${metaFailureMessage(res.body)}`);
}

/**
 * Finishes Embedded Signup (ADMIN only): swaps Meta's code for a long-lived token, subscribes the
 * app to the business account's webhooks (so replies and delivery receipts arrive), registers the
 * number for the Cloud API and stores it with its sealed token. From then on WhatsApp messages
 * go from this number. Audited without the token. In mock mode Meta is not called.
 */
export async function completeWhatsAppSignup(
  actor: SessionUser,
  raw: unknown,
  deps: WhatsAppDeps = {},
): Promise<CompleteSignupResult> {
  assertCan(actor, "admin.manage");
  const input = parseInput(completeSignupSchema, raw);
  const config = deps.config ?? whatsappConfig();
  if (!signupAvailable(config) || !config.key)
    throw new AppError("VALIDATION", "Connecting a WhatsApp number isn't set up on this server.");
  const organisationId = actor.organisationId;
  const now = deps.now ?? new Date();

  // A business account belongs to one organisation only.
  const where = {
    provider_externalAccountId: { provider: "WHATSAPP" as const, externalAccountId: input.wabaId },
  };
  const owner = await db.channelConnection.findUnique({ where, select: { organisationId: true } });
  if (owner && owner.organisationId !== organisationId)
    throw new AppError(
      "CONFLICT",
      "That WhatsApp Business account is connected to another workspace. Disconnect it there first.",
    );

  let token: string;
  let expiresAt: Date | null = null;
  let phoneRegistered = true;
  let displayPhoneNumber: string | null = null;
  let verifiedName: string | null = null;
  if (config.mode === "mock") {
    token = `mock-token-${input.phoneNumberId}`;
    displayPhoneNumber = "+260 97 000 0000";
    const org = await db.organisation.findUnique({
      where: { id: organisationId },
      select: { name: true },
    });
    verifiedName = org?.name ?? null;
  } else {
    const http = deps.http ?? createFetchHttpClient();
    const g = config.graphUrl;
    const auth = (t: string) => ({ authorization: `Bearer ${t}` });
    try {
      const q = (extra: Record<string, string>) =>
        new URLSearchParams({
          client_id: config.appId!,
          client_secret: config.appSecret!,
          ...extra,
        }).toString();
      const short = ok(
        await http({ method: "GET", url: `${g}/oauth/access_token?${q({ code: input.code })}` }),
        "Meta didn't accept the sign-in",
      );
      token = String(short.access_token ?? "");
      if (!token) throw new AppError("VALIDATION", "Meta didn't return an access token.");
      let expiresIn = Number(short.expires_in) || 0;
      // Embedded Signup can hand out a short-lived token: swap it for a 60-day one when allowed.
      if (!expiresIn || expiresIn < 86_400) {
        const long = await http({
          method: "GET",
          url: `${g}/oauth/access_token?${q({ grant_type: "fb_exchange_token", fb_exchange_token: token })}`,
        }).catch(() => null);
        const body = (long?.body ?? {}) as Record<string, unknown>;
        if (long && long.status < 300 && typeof body.access_token === "string") {
          token = body.access_token;
          expiresIn = Number(body.expires_in) || 0;
        }
      }
      expiresAt = expiresIn > 0 ? new Date(now.getTime() + expiresIn * 1000) : null;

      ok(
        await http({
          method: "POST",
          url: `${g}/${input.wabaId}/subscribed_apps`,
          headers: auth(token),
          body: {},
        }),
        "Meta didn't subscribe the account to replies",
      );
      const reg = await http({
        method: "POST",
        url: `${g}/${input.phoneNumberId}/register`,
        headers: auth(token),
        body: {
          messaging_product: "whatsapp",
          pin: twoStepPin(null, deps.random ?? Math.random),
        },
      });
      if (!(reg.status < 300 || isAlreadyRegistered(reg.status, reg.body))) {
        phoneRegistered = false;
        await log(organisationId, "FAILED", {
          op: "register",
          phoneNumberId: input.phoneNumberId,
          error: metaFailureMessage(reg.body),
        });
      }
      const info = await http({
        method: "GET",
        url: `${g}/${input.phoneNumberId}?fields=display_phone_number,verified_name`,
        headers: auth(token),
      }).catch(() => null);
      const b = (info && info.status < 300 ? info.body : {}) as Record<string, unknown>;
      displayPhoneNumber =
        typeof b.display_phone_number === "string" ? b.display_phone_number : null;
      verifiedName = typeof b.verified_name === "string" ? b.verified_name : null;
    } catch (err) {
      await log(organisationId, "FAILED", { op: "connect", error: toFailure(err) });
      if (err instanceof AppError) throw err;
      throw new AppError("VALIDATION", "Couldn't reach Meta. Try again in a moment.");
    }
  }

  const data = {
    label: verifiedName ?? displayPhoneNumber,
    token: sealToken(
      organisationId,
      "WHATSAPP",
      input.wabaId,
      { accessToken: token, userToken: token },
      config.key,
    ),
    tokenExpiresAt: expiresAt,
    status: "CONNECTED" as const,
    phoneNumberId: input.phoneNumberId,
    displayPhoneNumber,
    verifiedName,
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
        via: "EMBEDDED_SIGNUP",
      }),
    },
    () =>
      owner
        ? tdb.channelConnection.update({ where, data })
        : tdb.channelConnection.create({
            data: { provider: "WHATSAPP", externalAccountId: input.wabaId, ...data },
          }),
  );
  // One sending number per organisation: an older one stops sending (it keeps lead capture).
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
    summary: `WhatsApp number ${displayPhoneNumber ?? input.phoneNumberId} connected`,
  });
  return { phoneRegistered, displayPhoneNumber };
}

/** Disconnects the organisation's own number: its token is revoked and deleted. */
export async function disconnectWhatsAppNumber(
  actor: SessionUser,
  channelDeps: ChannelDeps = {},
): Promise<void> {
  assertCan(actor, "admin.manage");
  const row = await tenantDb(actor.organisationId).channelConnection.findFirst({
    where: { provider: "WHATSAPP", phoneNumberId: { not: null } },
    select: { id: true },
  });
  if (!row) throw new AppError("NOT_FOUND", "There's no WhatsApp number to disconnect.");
  await disconnectChannel(actor, { id: row.id }, channelDeps);
}

/** The number an organisation sends WhatsApp from, with its token; null for Ballo's shared one. */
export async function ownWhatsAppSender(
  organisationId: string,
  key: string | undefined = whatsappConfig().key,
): Promise<{ phoneNumberId: string; accessToken: string } | null> {
  const row = await tenantDb(organisationId).channelConnection.findFirst({
    where: { provider: "WHATSAPP", phoneNumberId: { not: null }, status: { not: "DISCONNECTED" } },
    select: {
      organisationId: true,
      provider: true,
      externalAccountId: true,
      token: true,
      phoneNumberId: true,
      tokenExpiresAt: true,
    },
  });
  if (!row?.phoneNumberId) return null;
  if (row.tokenExpiresAt && row.tokenExpiresAt.getTime() <= Date.now()) return null;
  const token = openToken(row, key);
  return token ? { phoneNumberId: row.phoneNumberId, accessToken: token.accessToken } : null;
}
