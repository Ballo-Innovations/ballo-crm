"use server";

// templates module - Message templates with merge fields (E14-04).
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  addStarterSet,
  createTemplate,
  deleteTemplate,
  restoreTemplate,
  setTemplateActive,
  updateTemplate,
} from "./mutations";
import {
  addCampaignTemplates,
  decideTemplate,
  refreshWhatsAppStatuses,
  sendTestEmail,
  submitWhatsAppTemplate,
} from "./library";
import {
  listComposerTemplates,
  resolveTemplate,
  TEMPLATE_MANAGERS,
  toTemplateRow,
} from "./queries";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(
  work: (user: SessionUser) => Promise<T>,
  changed = true,
): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    if (changed) {
      revalidatePath("/templates");
      revalidatePath("/settings");
    }
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/** Adds a template; returns it as saved (its approval depends on the writer and the rules). */
export async function createTemplateAction(input: Record<string, string>) {
  return run(async (user) => toTemplateRow(await createTemplate(user, input)));
}

export async function updateTemplateAction(id: string, input: Record<string, string>) {
  return run(async (user) => toTemplateRow(await updateTemplate(user, id, input)));
}

export async function setTemplateActiveAction(id: string, active: boolean) {
  return run(async (user) => toTemplateRow(await setTemplateActive(user, id, active)));
}

export async function deleteTemplateAction(id: string) {
  return run((user) => deleteTemplate(user, id));
}

/** Undo after Delete: the template comes back as it was. */
export async function restoreTemplateAction(id: string) {
  return run(async (user) => toTemplateRow(await restoreTemplate(user, id)));
}

/** The starter set in the organisation's words (its pack's templates, or the general ones). */
export async function addStarterTemplatesAction() {
  return run((user) => addStarterSet(user));
}

/** The templates the composer offers for a channel and the record's stage. */
export async function listComposerTemplatesAction(input: { channel: string; stageKey?: string }) {
  return run(
    async (user) => ({
      templates: await listComposerTemplates(user, input),
      /** Managers and admins get a link to write templates. */
      canManage: TEMPLATE_MANAGERS.includes(user.role),
    }),
    false,
  );
}

/** A template filled in for one record, with the fields that still need a value. */
export async function resolveTemplateAction(
  id: string,
  subject: { type: "contact" | "lead" | "opportunity"; id: string },
) {
  return run((user) => resolveTemplate(user, id, subject), false);
}

export async function decideTemplateAction(id: string, approve: boolean) {
  return run((user) => decideTemplate(user, id, approve));
}

export async function submitWhatsAppTemplateAction(id: string) {
  return run((user) => submitWhatsAppTemplate(user, id));
}

export async function refreshWhatsAppStatusesAction() {
  return run((user) => refreshWhatsAppStatuses(user));
}

export async function sendTestEmailAction(id: string) {
  return run((user) => sendTestEmail(user, id), false);
}

/** Adds the picked campaigns' messages on the picked channels. */
export async function addCampaignTemplatesAction(input: { keys: string[]; channels: string[] }) {
  return run((user) => addCampaignTemplates(user, input));
}
