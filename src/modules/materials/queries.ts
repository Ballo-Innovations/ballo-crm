// materials module - reads (E15-09). Every read goes through tenantDb for one organisation; the
// public link alone starts from the platform client, to find which organisation a code is in.

import "server-only";

import type { Prisma } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { assertCan, canEditRecord, opportunityReadFilter } from "@/lib/rbac";
import { tenantDb, type TenantClient } from "@/lib/tenant-db";
import { fileStore, type ObjectStore } from "@/modules/contracts/storage";

import { LINK_CODE, fileTypeOf, materialsForDeal } from "./service";
import {
  MATERIAL_EDITORS,
  type DealMaterials,
  type MaterialRow,
  type MaterialsView,
} from "./types";

const ROW_SELECT = {
  id: true,
  title: true,
  kind: true,
  sector: true,
  productCodes: true,
  roles: true,
  mime: true,
  size: true,
  sentCount: true,
  retiredAt: true,
  createdAt: true,
} satisfies Prisma.SalesAssetSelect;

async function productNames(db: TenantClient) {
  const rows = await db.product.findMany({ select: { code: true, name: true } });
  return new Map(rows.map((p) => [p.code, p.name]));
}

function row(
  a: Prisma.SalesAssetGetPayload<{ select: typeof ROW_SELECT }>,
  names: Map<string, string>,
): MaterialRow {
  return {
    id: a.id,
    title: a.title,
    kind: a.kind,
    sector: a.sector,
    productCodes: a.productCodes,
    productNames: a.productCodes.map((c) => names.get(c) ?? c),
    roles: a.roles,
    fileType: fileTypeOf(a.mime).label,
    size: a.size,
    sentCount: a.sentCount,
    retired: !!a.retiredAt,
    createdAt: a.createdAt.toISOString(),
  };
}

/** The library: every item, active first. Everyone reads; editors add and retire. */
export async function listMaterials(user: SessionUser): Promise<MaterialsView> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const [names, items] = await Promise.all([
    productNames(db),
    db.salesAsset.findMany({ select: ROW_SELECT, orderBy: [{ createdAt: "desc" }] }),
  ]);
  return {
    items: items.map((a) => row(a, names)).sort((a, b) => Number(a.retired) - Number(b.retired)),
    products: [...names]
      .map(([code, name]) => ({ code, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    canEdit: MATERIAL_EDITORS.includes(user.role),
  };
}

export async function visibleDeal(db: TenantClient, user: SessionUser, id: string) {
  const deal = await db.opportunity.findFirst({
    where: { AND: [{ id: String(id) }, opportunityReadFilter(user)] },
    select: {
      id: true,
      ownerId: true,
      accountId: true,
      productCodes: true,
      account: { select: { name: true, sector: true } },
    },
  });
  if (!deal) throw new AppError("NOT_FOUND", "That deal isn't available.");
  return deal;
}

/** The deal drawer's Proof material: active items that fit the deal's sector and products. */
export async function getDealMaterials(
  user: SessionUser,
  opportunityId: string,
): Promise<DealMaterials> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const deal = await visibleDeal(db, user, opportunityId);
  const [names, items, contacts] = await Promise.all([
    productNames(db),
    db.salesAsset.findMany({ where: { retiredAt: null }, select: ROW_SELECT }),
    db.contact.findMany({
      where: { accountId: deal.accountId },
      select: { id: true, firstName: true, lastName: true, email: true, phone: true },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    }),
  ]);
  const rows = items.map((a) => row(a, names));
  return {
    items: materialsForDeal(rows, {
      sector: deal.account.sector,
      productCodes: deal.productCodes,
    }),
    contacts: contacts.map((c) => ({
      id: c.id,
      name: `${c.firstName} ${c.lastName}`.trim(),
      firstName: c.firstName,
      email: c.email,
      phone: c.phone,
    })),
    canSend: canEditRecord(user, deal),
  };
}

/** Active items for the composer's picker, by title. */
export async function materialOptions(user: SessionUser): Promise<MaterialRow[]> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const [names, items] = await Promise.all([
    productNames(db),
    db.salesAsset.findMany({
      where: { retiredAt: null },
      select: ROW_SELECT,
      orderBy: { title: "asc" },
    }),
  ]);
  return items.map((a) => row(a, names));
}

/**
 * The public link (/m/<code>): the item's bytes, retired or not, so links already sent keep
 * working. The code is unique across the platform and names the organisation.
 */
export async function openMaterialLink(
  code: string,
  store: Pick<ObjectStore, "get"> = fileStore,
): Promise<{ title: string; mime: string; body: Uint8Array } | null> {
  if (!LINK_CODE.test(code)) return null;
  const link = await platformDb.trackedLink.findUnique({
    where: { code },
    select: { organisationId: true, assetId: true },
  });
  if (!link?.assetId) return null;
  const asset = await tenantDb(link.organisationId).salesAsset.findUnique({
    where: { id: link.assetId },
    select: { title: true, mime: true, storageKey: true },
  });
  if (!asset) return null;
  return { title: asset.title, mime: asset.mime, body: await store.get(asset.storageKey) };
}

/** An item's bytes for a signed-in download from the library. */
export async function readMaterial(
  user: SessionUser,
  id: string,
  store: Pick<ObjectStore, "get"> = fileStore,
) {
  assertCan(user, "records.view");
  const asset = await tenantDb(user.organisationId).salesAsset.findUnique({
    where: { id: String(id) },
    select: { title: true, mime: true, storageKey: true },
  });
  if (!asset) throw new AppError("NOT_FOUND", "That material isn't available.");
  return { title: asset.title, mime: asset.mime, body: await store.get(asset.storageKey) };
}
