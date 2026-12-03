import "server-only";

import type { Prisma } from "@prisma/client";

import { tenantDb } from "@/lib/tenant-db";
import { accountReadFilter, can, type RbacUser } from "@/lib/rbac";
import { customTextIds, loadDefs } from "@/modules/customfields/queries";

import { initialsOf, searchTerm } from "./service";
import { SEARCH_PER_GROUP, type SearchResult } from "./types";

/**
 * ⌘K search (E8-06): accounts, contacts, opportunities and contracts whose name matches, at most
 * five a group, only on accounts the user may see (a rep: their team's).
 */
export async function searchRecords(user: RbacUser, raw: string): Promise<SearchResult[]> {
  const db = tenantDb(user.organisationId);
  const q = searchTerm(raw);
  if (!q || !can(user, "records.view")) return [];
  const has = { contains: q, mode: "insensitive" as const };
  const account: Prisma.AccountWhereInput = accountReadFilter(user);
  const words = q.split(" ");
  // E18-03: text custom fields are searched too.
  const defs = await loadDefs(db, undefined, { activeOnly: true });
  const [accountIds, contactIds, dealIds] = await Promise.all(
    (["ACCOUNT", "CONTACT", "OPPORTUNITY"] as const).map((e) =>
      customTextIds(user.organisationId, e, defs, q, 50),
    ),
  );
  const byCustom = (ids: string[] | undefined) => (ids?.length ? [{ id: { in: ids } }] : []);
  const contactWhere: Prisma.ContactWhereInput = {
    account,
    OR: [
      { firstName: has },
      { lastName: has },
      { email: has },
      ...byCustom(contactIds),
      ...(words.length > 1
        ? [
            {
              AND: [
                { firstName: { contains: words[0]!, mode: "insensitive" as const } },
                { lastName: { contains: words.slice(1).join(" "), mode: "insensitive" as const } },
              ],
            },
          ]
        : []),
    ],
  };
  const take = SEARCH_PER_GROUP;
  const [accounts, contacts, opps, contracts, products, objections] = await Promise.all([
    db.account.findMany({
      where: { AND: [account, { OR: [{ name: has }, ...byCustom(accountIds)] }] },
      select: { id: true, name: true, city: true, sectorOption: { select: { name: true } } },
      orderBy: { name: "asc" },
      take,
    }),
    db.contact.findMany({
      where: contactWhere,
      select: {
        id: true,
        firstName: true,
        lastName: true,
        title: true,
        accountId: true,
        account: { select: { name: true } },
      },
      orderBy: { lastName: "asc" },
      take,
    }),
    db.opportunity.findMany({
      where: { account, OR: [{ name: has }, ...byCustom(dealIds)] },
      select: { id: true, name: true, stage: true, account: { select: { name: true } } },
      orderBy: { updatedAt: "desc" },
      take,
    }),
    db.contract.findMany({
      where: { account, title: has },
      select: { id: true, title: true, status: true, account: { select: { name: true } } },
      orderBy: { endDate: "asc" },
      take,
    }),
    // E15-02: product sheets, by name, code or what the product is.
    db.product.findMany({
      where: { OR: [{ name: has }, { code: has }, { summary: has }] },
      select: { code: true, name: true, category: true },
      orderBy: { name: "asc" },
      take,
    }),
    // E15-08: objections, by what the buyer says or the approved answer.
    db.objection.findMany({
      where: { OR: [{ text: has }, { answer: has }] },
      select: { id: true, text: true, answer: true },
      orderBy: { text: "asc" },
      take,
    }),
  ]);
  const cap = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ");
  return [
    ...accounts.map((a) => ({
      id: a.id,
      group: "Accounts" as const,
      title: a.name,
      subtitle: [a.sectorOption.name, a.city].filter(Boolean).join(" · "),
      initials: initialsOf(a.name),
      href: `/accounts?open=${a.id}`,
    })),
    ...contacts.map((c) => {
      const name = `${c.firstName} ${c.lastName}`.trim();
      return {
        id: c.id,
        group: "Contacts" as const,
        title: name,
        subtitle: [c.title, c.account.name].filter(Boolean).join(" · "),
        initials: initialsOf(name),
        href: `/accounts?open=${c.accountId}&section=contacts`,
      };
    }),
    ...opps.map((o) => ({
      id: o.id,
      group: "Opportunities" as const,
      title: o.name,
      subtitle: `${o.account.name} · ${cap(o.stage)}`,
      initials: initialsOf(o.name),
      href: `/pipeline?open=${o.id}`,
    })),
    ...contracts.map((c) => ({
      id: c.id,
      group: "Contracts" as const,
      title: c.title,
      subtitle: `${c.account.name} · ${cap(c.status)}`,
      initials: initialsOf(c.title),
      href: `/contracts?open=${c.id}`,
    })),
    ...products.map((p) => ({
      id: `product:${p.code}`,
      group: "Products" as const,
      title: p.name,
      subtitle: `${p.category} · product sheet`,
      initials: initialsOf(p.name),
      href: `/products?open=${encodeURIComponent(p.code)}`,
    })),
    ...objections.map((o) => ({
      id: `objection:${o.id}`,
      group: "Objections" as const,
      title: o.text,
      subtitle: o.answer.length > 80 ? `${o.answer.slice(0, 79)}...` : o.answer,
      initials: "OB",
      href: `/playbook?open=o:${o.id}`,
    })),
  ];
}
