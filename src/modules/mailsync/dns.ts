// mailsync module - sender checks (E14-10): the DNS lookups behind Settings, Sending domains.
// Read-only public lookups of the organisation's own mail domains. Tests inject the resolver.

import "server-only";

import { resolveTxt } from "node:dns/promises";

import { MailboxStatus } from "@prisma/client";

import { AppError } from "@/lib/errors";
import type { RbacUser } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";

import {
  DKIM_SELECTORS,
  domainReport,
  sendingDomains,
  type DomainReport,
  type Records,
} from "./sending";
import { PUBLIC_MAIL_DOMAINS } from "./service";

/** The TXT records of a name: [] when there are none, null when the lookup itself failed. */
export type TxtResolver = (name: string) => Promise<Records>;

const LOOKUP_MS = 4_000;

export const dnsResolver: TxtResolver = async (name) => {
  try {
    const rows = await Promise.race([
      resolveTxt(name),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(Object.assign(new Error("timeout"), { code: "ETIMEOUT" })),
          LOOKUP_MS,
        ),
      ),
    ]);
    return rows.map((parts) => parts.join(""));
  } catch (err) {
    const code = (err as { code?: string }).code;
    // The name has no such record: an answer, not a failure.
    return code === "ENODATA" || code === "ENOTFOUND" ? [] : null;
  }
};

/**
 * Per sending domain (the domains of the mailboxes people send from): whether SPF, DKIM and
 * DMARC are in place and what to fix. Admins.
 */
export async function getSendingDomains(
  user: RbacUser,
  resolver: TxtResolver = dnsResolver,
): Promise<DomainReport[]> {
  if (user.role !== "ADMIN") throw new AppError("FORBIDDEN", "Sending domains are for admins.");
  const mailboxes = await tenantDb(user.organisationId).mailboxConnection.findMany({
    where: { sendAs: true, status: { not: MailboxStatus.REVOKED } },
    select: { address: true, provider: true },
    orderBy: { createdAt: "asc" },
  });
  return Promise.all(
    sendingDomains(mailboxes).map(async ({ domain, provider }) => {
      if (PUBLIC_MAIL_DOMAINS.has(domain)) {
        return domainReport(domain, provider, { spf: [], dkim: [], dmarc: [] });
      }
      const [spf, dmarc, ...dkim] = await Promise.all([
        resolver(domain),
        resolver(`_dmarc.${domain}`),
        ...DKIM_SELECTORS[provider].map((s) => resolver(`${s}._domainkey.${domain}`)),
      ]);
      // Any selector that answered counts; all failed means nothing can be said.
      const found = dkim.flatMap((r) => r ?? []);
      return domainReport(domain, provider, {
        spf: spf ?? null,
        dmarc: dmarc ?? null,
        dkim: found.length || dkim.some((r) => r !== null) ? found : null,
      });
    }),
  );
}
