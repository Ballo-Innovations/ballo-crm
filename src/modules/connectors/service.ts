// connectors module (E18-06) - pure logic: what a chat alert says, and what goes to accounting.
// Unit-tested in `service.test.ts`. No database, no network.

import type {
  AccountingCustomer,
  AccountingInvoiceDraft,
  AccountingInvoiceLine,
} from "@/modules/integrations/types";
import { URL_REFUSAL_MESSAGE, checkEndpointUrl } from "@/modules/webhooks/service";

import type { ChatEvent, ChatEventKey } from "./types";

const clip = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;

/** One line of plain text for the channel, and the record's path in the app. */
export function chatMessage(event: ChatEvent): { text: string; path: string } {
  switch (event.type) {
    case "deal.won":
      return {
        text: `Deal won: ${event.dealName} at ${event.accountName}, ${event.amountText}${
          event.ownerName ? `. Owner: ${event.ownerName}` : ""
        }.`,
        path: `/pipeline?open=${event.dealId}`,
      };
    case "lead.gold":
      return {
        text: `Gold lead arrived: ${event.company}${
          event.contactName ? ` (${event.contactName})` : ""
        }${event.source ? `, from ${event.source}` : ""}.`,
        path: `/leads?open=${event.leadId}`,
      };
    case "approval.requested":
      return {
        text: `Approval requested: ${event.requesterName ?? "A rep"} asks for ${
          event.discountText
        } off quote ${event.quoteLabel} for ${event.accountName}. Reason: ${clip(event.reason, 200)}`,
        path: `/pipeline?open=${event.dealId}`,
      };
    case "renewal.due":
      return {
        text: `Renewal due: ${event.title} for ${event.accountName} ends on ${event.endsOn}, ${
          event.daysLeft === 1 ? "1 day" : `${event.daysLeft} days`
        } from now.`,
        path: `/contracts?open=${event.contractId}`,
      };
  }
}

/** The full link back to a record. */
export function recordUrl(appUrl: string, path: string): string {
  return `${appUrl.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
}

type ChatSetting = { active: boolean; events: string[] } | null;

/** Why an event is not posted, or null when it is. */
export function chatSkip(setting: ChatSetting, type: ChatEventKey): "OFF" | "NOT_CHOSEN" | null {
  if (!setting || !setting.active) return "OFF";
  return setting.events.includes(type) ? null : "NOT_CHOSEN";
}

/** The first renewal alert goes at the 30 day mark, once: the mark only ever moves down. */
export function renewalAlertDue(mark: number | null, previousMark: number | null): boolean {
  return mark !== null && mark <= 30 && (previousMark === null || previousMark > 30);
}

/**
 * A chat webhook address as saved: https, no credentials, not a local or private address.
 * Returns the problem in plain words, or null.
 */
export function chatUrlProblem(raw: string): string | null {
  const check = checkEndpointUrl(raw);
  if (check.ok) return null;
  return check.reason === "CREDENTIALS"
    ? "Leave the user name and password out of the address."
    : URL_REFUSAL_MESSAGE[check.reason];
}

/** The end of a secret, for the settings screen. Short secrets show nothing. */
export function last4(secret: string): string | null {
  return secret.length >= 12 ? secret.slice(-4) : null;
}

/** The sealing context: a secret copied onto another organisation's row does not open there. */
export function secretContext(organisationId: string, kind: string): string {
  return `connector:${organisationId}:${kind}`;
}

export function customerFor(
  account: { id: string; name: string },
  email?: string | null,
): AccountingCustomer {
  return email
    ? { externalRef: account.id, name: account.name, email }
    : { externalRef: account.id, name: account.name };
}

type ContractForInvoice = { id: string; title: string; annualValue: number };
type QuoteForInvoice = {
  id: string;
  label: string;
  total: number;
  lines: { description: string; quantity: number; total: number }[];
};

/** A signed contract as an invoice draft: one line, its first year's value. */
export function contractInvoice(
  contract: ContractForInvoice,
  customerRef: string,
  currency: string,
): AccountingInvoiceDraft {
  return {
    externalRef: `contract:${contract.id}`,
    customerRef,
    title: contract.title,
    currency,
    lines: [{ description: contract.title, quantity: 1, unitPrice: contract.annualValue }],
    total: contract.annualValue,
  };
}

/**
 * An accepted quote as an invoice draft. Each line carries its own total (discounts and set-up
 * fee included) as one unit, so the draft adds up to exactly what the customer accepted.
 */
export function quoteInvoice(
  quote: QuoteForInvoice,
  customerRef: string,
  currency: string,
): AccountingInvoiceDraft {
  const lines: AccountingInvoiceLine[] = quote.lines.map((l) => ({
    description: l.quantity > 1 ? `${l.description} x ${l.quantity}` : l.description,
    quantity: 1,
    unitPrice: l.total,
  }));
  const sum = lines.reduce((s, l) => s + l.unitPrice, 0);
  // A quote whose lines do not add up to its total (rounding of an older version) gets the rest
  // as a line of its own instead of a draft that disagrees with the quote.
  if (sum !== quote.total) {
    lines.push({ description: "Adjustment", quantity: 1, unitPrice: quote.total - sum });
  }
  return {
    externalRef: `quote:${quote.id}`,
    customerRef,
    title: `Quote ${quote.label}`,
    currency,
    lines,
    total: quote.total,
  };
}
