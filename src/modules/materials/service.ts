// materials module - proof material (E15-09): case studies, datasheets and presentations a rep
// sends to a buyer. Pure rules: which items fit a deal, in what order, and the default message.

import type { CommitteeRole, SalesAssetKind } from "@prisma/client";

import { FILE_TYPES } from "@/modules/files/service";
import { type SectorKey } from "@/modules/sectors/types";

export const KIND_LABEL: Record<SalesAssetKind, string> = {
  CASE_STUDY: "Case study",
  DATASHEET: "Datasheet",
  PRESENTATION: "Presentation",
  OTHER: "Other",
};

export type MaterialCore = {
  id: string;
  title: string;
  sector: SectorKey | null;
  productCodes: readonly string[];
  retired: boolean;
};

export type DealFit = { sector: SectorKey | null; productCodes: readonly string[] };

/**
 * An item fits a deal unless it is tied to something the deal is not: a sector other than the
 * account's, or products the deal includes none of. Untied items fit every deal. Retired items
 * are never offered.
 */
export function materialFits(m: MaterialCore, deal: DealFit): boolean {
  if (m.retired) return false;
  if (m.sector && m.sector !== deal.sector) return false;
  if (m.productCodes.length && !m.productCodes.some((c) => deal.productCodes.includes(c))) {
    return false;
  }
  return true;
}

/** How closely an item matches: same sector 2, each shared product 1. */
export function fitScore(m: MaterialCore, deal: DealFit): number {
  const sector = m.sector && m.sector === deal.sector ? 2 : 0;
  return sector + m.productCodes.filter((c) => deal.productCodes.includes(c)).length;
}

/** The items to offer on a deal, closest first, then by title. */
export function materialsForDeal<T extends MaterialCore>(items: readonly T[], deal: DealFit): T[] {
  return items
    .filter((m) => materialFits(m, deal))
    .sort((a, b) => fitScore(b, deal) - fitScore(a, deal) || a.title.localeCompare(b.title));
}

/**
 * The items to offer one committee member (role briefs): those that fit the deal and are written
 * for their role or for anyone. Items written for the role come first, then the kinds of proof
 * the role trusts (in that order), then deal fit, then title.
 */
export function materialsForRole<
  T extends MaterialCore & { roles: readonly CommitteeRole[]; kind: SalesAssetKind },
>(items: readonly T[], deal: DealFit, role: CommitteeRole, proof: readonly SalesAssetKind[]): T[] {
  const kindRank = (k: SalesAssetKind) => {
    const i = proof.indexOf(k);
    return i === -1 ? proof.length : i;
  };
  return items
    .filter((m) => materialFits(m, deal) && (m.roles.length === 0 || m.roles.includes(role)))
    .sort(
      (a, b) =>
        Number(b.roles.includes(role)) - Number(a.roles.includes(role)) ||
        kindRank(a.kind) - kindRank(b.kind) ||
        fitScore(b, deal) - fitScore(a, deal) ||
        a.title.localeCompare(b.title),
    );
}

/** Items for a product (a recommendation card's link): retired ones are not offered. */
export function materialsForProduct<T extends MaterialCore>(
  items: readonly T[],
  code: string,
): T[] {
  return items.filter((m) => !m.retired && m.productCodes.includes(code));
}

/** The message a send starts from; {link} becomes the item's link. */
export function materialMessage(
  title: string,
  firstName: string,
  channel: "EMAIL" | "SMS",
): string {
  const hello = firstName ? `Hello ${firstName},` : "Hello,";
  return channel === "SMS"
    ? `${hello} here is "${title}": {link}`
    : `${hello}\n\nAs promised, here is "${title}":\n{link}\n\nI'm happy to talk it through.`;
}

/** Puts the link where {link} is, or after the message. */
export function withLink(message: string, link: string): string {
  return message.includes("{link}") ? message.split("{link}").join(link) : `${message}\n${link}`;
}

/** The short code in a link: 12 letters and digits. */
export const LINK_CODE = /^[A-Za-z0-9]{12}$/;

/** The label and download name for a stored item, from its type: "Lusaka bank case study.pdf". */
export function fileTypeOf(mime: string): { label: string; ext: string } {
  const t = FILE_TYPES.find((f) => f.mime === mime);
  return t ? { label: t.label, ext: t.ext } : { label: "File", ext: "bin" };
}

export function downloadName(title: string, mime: string): string {
  const safe = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim() || "material";
  return `${safe}.${fileTypeOf(mime).ext}`;
}
