// portal module - the customer portal (E21-17). Pure: no DB access, no I/O.
// A link sent to a person opens a page with their invoices, payments and contracts, and a form
// to correct their own details. The link expires and can be withdrawn.

const DAY = 86_400_000;

/** How long a link can be made to last, in days. */
export const PORTAL_DAYS = [7, 30, 90] as const;
export const DEFAULT_PORTAL_DAYS = 30;
export const NAME_MAX = 80;

export type LinkState = "active" | "expired" | "revoked";

/** Where a link stands: withdrawn wins over expired. It works up to its expiry instant. */
export function linkState(link: { expiresAt: Date; revokedAt: Date | null }, now: Date): LinkState {
  if (link.revokedAt) return "revoked";
  return now.getTime() >= link.expiresAt.getTime() ? "expired" : "active";
}

export const LINK_STATE_LABEL: Record<LinkState, string> = {
  active: "Active",
  expired: "Expired",
  revoked: "Withdrawn",
};

/** When a link made `now` for `days` stops working. */
export function portalExpiry(now: Date, days: number): Date {
  return new Date(now.getTime() + days * DAY);
}

/** The address of a portal page: the token is the only secret. */
export function portalPath(token: string): string {
  return `/portal/${token}`;
}

/**
 * The address to send, on the app's public host when it is known; otherwise the path alone,
 * which the browser completes.
 */
export function portalUrl(token: string, appUrl: string | null | undefined): string {
  const base = (appUrl ?? "").trim().replace(/\/+$/, "");
  return /^https?:\/\//.test(base) ? `${base}${portalPath(token)}` : portalPath(token);
}

/** "Ruth" for the greeting; the account's name when the link is not for one person. */
export function greetingName(
  contact: { firstName: string; lastName: string } | null,
  accountName: string,
): string {
  const first = contact?.firstName.trim();
  return first || accountName;
}

/** Which of a person's details changed, by field name: what the audit row lists. */
export function changedFields(
  before: Record<string, string | null>,
  after: Record<string, string | null>,
): string[] {
  return Object.keys(after).filter((k) => (before[k] ?? null) !== (after[k] ?? null));
}
