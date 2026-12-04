// knowledge module - reads (E15-02). Every read goes through tenantDb for one organisation.

import "server-only";

import type { Prisma } from "@prisma/client";

import type { SessionUser } from "@/lib/auth";
import { assertCan } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";

import { completeness, searchSheets, specsOf, type SearchHit, type SheetContent } from "./service";
import { KNOWLEDGE_EDITORS, type ProductSheet, type SheetsView } from "./types";

const SHEET_SELECT = {
  code: true,
  name: true,
  category: true,
  listPrice: true,
  summary: true,
  audience: true,
  benefits: true,
  specs: true,
  sla: true,
  prerequisites: true,
  availability: true,
  knowledgeUpdatedAt: true,
  knowledgeUpdatedById: true,
  faqs: { orderBy: { position: "asc" }, select: { question: true, answer: true } },
} satisfies Prisma.ProductSelect;

type SheetRow = Prisma.ProductGetPayload<{ select: typeof SHEET_SELECT }>;

function contentOf(p: SheetRow): SheetContent {
  return {
    summary: p.summary ?? "",
    audience: p.audience ?? "",
    benefits: p.benefits,
    specs: specsOf(p.specs),
    sla: p.sla ?? "",
    prerequisites: p.prerequisites ?? "",
    availability: p.availability ?? "",
    faqs: p.faqs,
  };
}

/** Every product's sheet, for the Product sheets page. Every member reads them. */
export async function listSheets(user: SessionUser): Promise<SheetsView> {
  assertCan(user, "records.view");
  const db = tenantDb(user.organisationId);
  const rows = await db.product.findMany({ select: SHEET_SELECT, orderBy: { name: "asc" } });
  const ids = [
    ...new Set(rows.flatMap((r) => (r.knowledgeUpdatedById ? [r.knowledgeUpdatedById] : []))),
  ];
  const people = ids.length
    ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
    : [];
  const names = new Map(people.map((u) => [u.id, u.name ?? "A member"]));
  return {
    sheets: rows.map((p): ProductSheet => {
      const content = contentOf(p);
      return {
        ...content,
        code: p.code,
        name: p.name,
        category: p.category,
        listPrice: p.listPrice,
        completeness: completeness(content),
        updatedAt: p.knowledgeUpdatedAt?.toISOString() ?? null,
        updatedBy: p.knowledgeUpdatedById
          ? (names.get(p.knowledgeUpdatedById) ?? "A former member")
          : null,
      };
    }),
    canEdit: KNOWLEDGE_EDITORS.includes(user.role),
  };
}

/** One product's sheet, or null when the organisation has no such product. */
export async function getSheet(user: SessionUser, code: string): Promise<ProductSheet | null> {
  const { sheets } = await listSheets(user);
  return sheets.find((s) => s.code === code) ?? null;
}

/** Search across every sheet, best match first. */
export async function searchKnowledge(user: SessionUser, query: string): Promise<SearchHit[]> {
  const { sheets } = await listSheets(user);
  return searchSheets(sheets, query);
}
