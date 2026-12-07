// publicpages module - reads (E21-12). Admin lists go through the tenant client; the public page
// resolves its organisation from the slug in the address, never from anything the browser sends.

import "server-only";

import { PublicPageKind, type PublicPage } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import {
  getOrganisationLocale,
  organisationAccessFor,
  organisationIdForSlug,
  organisationIndustryRow,
} from "@/lib/organisation";
import { assertCan } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";

import { BOOKING_DAYS, pageFieldSchema, type PageField } from "./types";
import { openSlots, type Slot } from "./service";

export type PageRow = Omit<PublicPage, "fields"> & { fields: PageField[] };
export type Owner = { id: string; name: string };
export type BookingRow = {
  id: string;
  startsAt: Date;
  name: string;
  email: string | null;
  host: string;
  status: string;
};

export function fieldsOf(raw: unknown): PageField[] {
  const parsed = pageFieldSchema.array().safeParse(raw);
  return parsed.success ? parsed.data : [];
}

/** Settings, Forms and booking: every page, who may own bookings, and the next bookings. ADMIN. */
export async function listPublicPages(user: SessionUser, now: Date = new Date()) {
  assertCan(user, "admin.manage");
  const db = tenantDb(user.organisationId);
  const [pages, members, bookings] = await Promise.all([
    db.publicPage.findMany({ orderBy: { createdAt: "asc" } }),
    db.membership.findMany({
      where: { active: true },
      select: { user: { select: { id: true, name: true } } },
    }),
    db.booking.findMany({
      where: { startsAt: { gte: now }, status: "CONFIRMED" },
      orderBy: { startsAt: "asc" },
      take: 20,
      select: { id: true, startsAt: true, name: true, email: true, hostId: true, status: true },
    }),
  ]);
  const owners: Owner[] = members.map((m) => m.user).sort((a, b) => a.name.localeCompare(b.name));
  const names = new Map(owners.map((o) => [o.id, o.name]));
  return {
    pages: pages.map((p) => ({ ...p, fields: fieldsOf(p.fields) })) as PageRow[],
    owners,
    bookings: bookings.map((b) => ({
      ...b,
      host: names.get(b.hostId) ?? "Someone",
    })) as BookingRow[],
  };
}

/** The busy times of a page's owners in the booking window. */
export async function busyFor(db: TenantClient, ownerIds: readonly string[], now: Date) {
  return db.booking.findMany({
    where: {
      hostId: { in: [...ownerIds] },
      status: "CONFIRMED",
      endsAt: { gt: now },
      startsAt: { lt: new Date(now.getTime() + (BOOKING_DAYS + 1) * 86_400_000) },
    },
    select: { hostId: true, startsAt: true, endsAt: true },
  });
}

export type PublicView = {
  organisation: string;
  orgSlug: string;
  page: PageRow;
  timeZone: string;
  slots: Slot[];
  closed: boolean;
};

/** The page at /f/<org>/<slug>, or null when there is none, it is switched off or suspended. */
export async function getPublicPage(
  orgSlug: string,
  pageSlug: string,
  now: Date = new Date(),
): Promise<PublicView | null> {
  const organisationId = await organisationIdForSlug(orgSlug);
  if (!organisationId) return null;
  const db = tenantDb(organisationId);
  const page = await db.publicPage.findFirst({
    where: { slug: pageSlug.toLowerCase(), active: true },
  });
  if (!page) return null;
  const [{ timeZone }, row, access] = await Promise.all([
    getOrganisationLocale(organisationId),
    organisationIndustryRow(organisationId),
    organisationAccessFor(organisationId, now),
  ]);
  const view: PublicView = {
    organisation: row.name,
    orgSlug: orgSlug.toLowerCase(),
    page: { ...page, fields: fieldsOf(page.fields) },
    timeZone,
    slots: [],
    closed: access !== "FULL",
  };
  if (page.kind === PublicPageKind.BOOKING) view.slots = await slotsFor(db, page, now, timeZone);
  return view;
}

export async function slotsFor(db: TenantClient, page: PublicPage, now: Date, timeZone: string) {
  if (!page.minutes || page.startMinute === null || page.endMinute === null) return [];
  return openSlots({
    minutes: page.minutes,
    ownerIds: page.ownerIds,
    weekdays: page.weekdays,
    startMinute: page.startMinute,
    endMinute: page.endMinute,
    busy: await busyFor(db, page.ownerIds, now),
    now,
    timeZone,
  });
}
