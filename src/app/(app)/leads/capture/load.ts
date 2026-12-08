import "server-only";

import QRCode from "qrcode";

import type { SessionUser } from "@/lib/auth";
import { formatterFor } from "@/lib/organisation";
import { appUrl } from "@/modules/contracts/links";
import { getCurrentOrganisation } from "@/modules/organisations/queries";
import { listPublicPages } from "@/modules/publicpages/queries";

import type { FormsView } from "./forms-section";

/** Lead capture, Forms and QR codes: every page with its QR code drawn here, and the bookings. */
export async function formsView(user: SessionUser): Promise<FormsView> {
  const [list, org, fmt] = await Promise.all([
    listPublicPages(user),
    getCurrentOrganisation(user),
    formatterFor(user.organisationId),
  ]);
  const base = `${appUrl()}/f/${org?.slug ?? ""}`;
  const pages = await Promise.all(
    list.pages.map(async (p) => ({
      id: p.id,
      kind: p.kind,
      slug: p.slug,
      title: p.title,
      intro: p.intro,
      fields: p.fields,
      consentText: p.consentText,
      thankYou: p.thankYou,
      active: p.active,
      minutes: p.minutes,
      ownerIds: p.ownerIds,
      weekdays: p.weekdays,
      startMinute: p.startMinute,
      endMinute: p.endMinute,
      submissions: p.submissions,
      qrSvg: await QRCode.toString(`${base}/${p.slug}`, { type: "svg", margin: 1 }),
    })),
  );
  return {
    pages,
    owners: list.owners,
    bookings: list.bookings.map((b) => ({
      id: b.id,
      when: fmt.dateTime(b.startsAt),
      name: b.name,
      email: b.email,
      host: b.host,
    })),
    base,
  };
}
