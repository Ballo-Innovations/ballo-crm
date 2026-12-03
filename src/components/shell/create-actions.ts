import type { Role } from "@/lib/auth-session";
import { can, type Capability } from "@/lib/rbac";

/**
 * The "create" shortcuts shared by Quick add and the command palette. Each opens the real form
 * through the page's `?open=new` drawer, and only for roles that may save it. An account can also
 * still be made by converting a lead.
 */
export type CreateAction = {
  id: "new-lead" | "new-account" | "new-opportunity" | "log-engagement";
  title: string;
  href: string;
  capability: Capability;
  keywords: string[];
};

export const CREATE_ACTIONS: CreateAction[] = [
  {
    id: "new-lead",
    title: "New lead",
    href: "/leads?open=new",
    capability: "records.edit",
    keywords: ["add", "create", "prospect", "enquiry"],
  },
  {
    id: "new-account",
    title: "New account",
    href: "/accounts?open=new",
    capability: "records.edit",
    keywords: ["add", "create", "company", "customer", "client"],
  },
  {
    id: "new-opportunity",
    title: "New opportunity",
    href: "/pipeline?open=new",
    capability: "records.edit",
    keywords: ["add", "create", "deal"],
  },
  {
    id: "log-engagement",
    title: "Log engagement",
    href: "/engagement?open=new",
    capability: "engagement.log",
    keywords: ["add", "event", "tour", "demo", "meeting"],
  },
];

export function createActionsFor(role: Role): CreateAction[] {
  return CREATE_ACTIONS.filter((a) => can({ role }, a.capability));
}
