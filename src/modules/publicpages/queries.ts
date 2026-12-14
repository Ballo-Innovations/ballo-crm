// publicpages module - reads (E21-12). Admin lists go through the tenant client; the public page
// resolves its organisation from the slug in the address, never from anything the browser sends.

import "server-only";

import { LeadChannel, PublicPageKind, type PublicPage } from "@prisma/client";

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
import { followUpFields, followUpName, type FollowUpField } from "./follow-up";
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

export type FollowUpLead = {
  id: string;
  name: string;
  company: string;
  email: string | null;
  phone: string | null;
};
export type FormFollowUp = {
  pageId: string;
  title: string;
  intro: string | null;
  /** This form's leads not yet in one of its follow-up campaigns, newest first. */
  leads: FollowUpLead[];
  /** The last follow-up sent for this form, if any. */
  last: { name: string; when: Date; people: number } | null;
  /** The placeholders every one of these leads can fill (`followUpFields`). */
  fields: FollowUpField[];
};

/**
 * Lead capture: the people a form brought in who have not been followed up yet, and the last
 * follow-up campaign. ADMIN, like the forms themselves. Null when the page is not this
 * organisation's.
 */
export async function formFollowUp(
  user: SessionUser,
  pageId: string,
): Promise<FormFollowUp | null> {
  assertCan(user, "admin.manage");
  const db = tenantDb(user.organisationId);
  const page = await db.publicPage.findFirst({
    where: { id: pageId },
    select: { id: true, slug: true, title: true, intro: true },
  });
  if (!page) return null;
  const name = followUpName(page.title);
  const [leads, last] = await Promise.all([
    db.lead.findMany({
      where: {
        channel: LeadChannel.WEB_FORM,
        intake: { path: ["page"], equals: page.slug },
        campaignSends: { none: { campaign: { name } } },
      },
      orderBy: { createdAt: "desc" },
      take: 500,
      select: { id: true, contactName: true, company: true, email: true, phone: true },
    }),
    db.campaign.findFirst({
      where: { name },
      orderBy: { createdAt: "desc" },
      select: { name: true, createdAt: true, _count: { select: { sends: true } } },
    }),
  ]);
  return {
    pageId: page.id,
    title: page.title,
    intro: page.intro,
    leads: leads.map((l) => ({
      id: l.id,
      name: l.contactName,
      company: l.company,
      email: l.email,
      phone: l.phone,
    })),
    last: last ? { name: last.name, when: last.createdAt, people: last._count.sends } : null,
    fields: followUpFields(leads.map((l) => ({ name: l.contactName, company: l.company }))),
  };
}

/** A form's poster or QR code: the page and where it lives. ADMIN. Null when not this organisation's. */
export async function pageForPoster(user: SessionUser, pageId: string) {
  assertCan(user, "admin.manage");
  const db = tenantDb(user.organisationId);
  const [page, org] = await Promise.all([
    db.publicPage.findFirst({
      where: { id: pageId },
      select: { slug: true, title: true, intro: true },
    }),
    db.organisation.findFirst({
      where: { id: user.organisationId },
      select: { name: true, slug: true },
    }),
  ]);
  return page && org ? { ...page, organisation: org.name, orgSlug: org.slug } : null;
}

/**
 * E16-04: the next open times of one person, from the organisation's active booking page that
 * lists them, for the agent to offer a qualified lead. Null when they have no booking page.
 */
export async function slotsForOwner(
  organisationId: string,
  ownerId: string,
  now: Date,
  limit: number,
): Promise<{
  page: PublicPage;
  timeZone: string;
  slots: { startsAt: Date; hostId: string }[];
} | null> {
  const db = tenantDb(organisationId);
  const page = await db.publicPage.findFirst({
    where: {
      kind: PublicPageKind.BOOKING,
      active: true,
      ownerIds: { has: ownerId },
      meetingTypeId: { not: null },
    },
    orderBy: { createdAt: "asc" },
  });
  if (!page) return null;
  const { timeZone } = await getOrganisationLocale(organisationId);
  const slots = (await slotsFor(db, page, now, timeZone)).filter((s) => s.hostId === ownerId);
  return { page, timeZone, slots: slots.slice(0, limit) };
}
