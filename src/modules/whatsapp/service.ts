// WhatsApp Business on the workspace's own number, connected through BalloAds (which holds the
// Meta app and the number's token). Pure helpers only.

/** BalloAds' Embedded Signup settings for the Meta popup, or null when it is switched off. */
export type SignupConfig = {
  appId: string;
  configId: string;
  graphVersion: string;
  sessionInfoVersion: string;
};

function rec(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** BalloAds' `embedded-signup/config` answer as ours; null when off or incomplete. */
export function readSignupConfig(body: unknown): SignupConfig | null {
  const b = rec(body);
  const appId = str(b.appId);
  const configId = str(b.configId);
  if (b.enabled !== true || !appId || !configId) return null;
  const version = str(b.graphApiVersion);
  return {
    appId,
    configId,
    graphVersion: version && /^v\d+(\.\d+)?$/.test(version) ? version : "v22.0",
    sessionInfoVersion: str(b.sessionInfoVersion) ?? "3",
  };
}

/** A connected number as BalloAds describes it (no secrets). */
export type WorkspaceNumber = {
  phoneNumberId: string;
  businessAccountId: string;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  tokenExpiresAt: Date | null;
  phoneRegistered: boolean;
};

function date(v: unknown): Date | null {
  if (typeof v !== "string" || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** BalloAds' workspace connection answer; null when it is missing the ids. */
export function readWorkspaceNumber(body: unknown): WorkspaceNumber | null {
  const b = rec(body);
  const phoneNumberId = str(b.phoneNumberId);
  const businessAccountId = str(b.businessAccountId);
  if (!phoneNumberId || !businessAccountId) return null;
  return {
    phoneNumberId,
    businessAccountId,
    displayPhoneNumber: str(b.displayPhoneNumber),
    verifiedName: str(b.verifiedName),
    tokenExpiresAt: date(b.tokenExpiresAt),
    phoneRegistered: b.phoneRegistered !== false,
  };
}

/** A person-readable reason from a BalloAds/Meta failure body (ProblemDetails or `{error}`). */
export function failureMessage(body: unknown, fallback: string): string {
  const b = rec(body);
  return (
    str(b.detail) ??
    str(rec(b.error).message) ??
    str(b.error) ??
    str(b.title) ??
    str(b.message) ??
    fallback
  );
}

/** The CRM webhook BalloAds forwards a workspace's replies and receipts to. */
export function workspaceWebhookUrl(appUrl: string, orgSlug: string): string {
  return `${appUrl.replace(/\/+$/, "")}/api/v1/webhooks/balloads?org=${encodeURIComponent(orgSlug)}`;
}

/** "Connected" when the number can send; warns in its last week and once it has expired. */
export function numberHealth(
  tokenExpiresAt: Date | null,
  now: Date,
): "CONNECTED" | "EXPIRING" | "EXPIRED" {
  if (!tokenExpiresAt) return "CONNECTED";
  const left = tokenExpiresAt.getTime() - now.getTime();
  if (left <= 0) return "EXPIRED";
  return left < 7 * 24 * 3600 * 1000 ? "EXPIRING" : "CONNECTED";
}
