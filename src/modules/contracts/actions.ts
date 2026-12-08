"use server";

// contracts module - Templates, PDF, e-sign, renewals.
// Owner: Dev C | Epic: E7 (docs/04-delivery/03-tickets.csv)
//
// Server actions: the session user -> the checked, validated, audited write in mutations.ts.

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import {
  createContract,
  createTemplate,
  decideContractApproval,
  requestContractApproval,
  setContractApprovalRule,
  deleteDraft,
  duplicateContract,
  generateContractPdf,
  renewContract,
  resendSigningLink,
  saveEmailTemplates,
  sendContract,
  setTemplateArchived,
  signContract,
  terminateContract,
  updateDraft,
  updateTemplate,
  voidContract,
} from "./mutations";
import { contractSummary, prefillFor } from "./queries";
import type { MergeValues } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(
  work: (user: SessionUser) => Promise<T>,
  paths: string[] = ["/contracts"],
): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    for (const p of paths) revalidatePath(p);
    return { ok: true, data };
  } catch (err) {
    return fail(err);
  }
}

/** The error body for the client; unexpected errors are logged on the server first. */
function fail(err: unknown): { ok: false } & ErrorBody {
  if (!(err instanceof AppError)) console.error("[contracts]", err);
  return { ok: false, ...errorResponse(err).body };
}

export async function prefillAction(accountId: string, opportunityId: string | null) {
  return run(async (user): Promise<MergeValues> => {
    const p = await prefillFor(
      user,
      String(accountId),
      opportunityId ? String(opportunityId) : null,
    );
    if (!p) throw new AppError("NOT_FOUND", "That account isn't available.");
    return p.values;
  });
}

export async function createContractAction(input: {
  templateId: string;
  accountId: string;
  opportunityId?: string;
  title?: string;
  values: MergeValues;
}) {
  return run(async (user) => (await createContract(user, input)).id);
}

export async function generatePdfAction(id: string) {
  return run(async (user) => (await generateContractPdf(user, id)).id);
}

export async function sendContractAction(
  id: string,
  input: { signers: { name: string; email: string }[] },
) {
  return run(async (user) => (await sendContract(user, id, input)).id);
}

export async function updateDraftAction(
  id: string,
  input: { title?: string; values: MergeValues },
) {
  return run(async (user) => (await updateDraft(user, String(id), input)).id);
}

export async function requestApprovalAction(id: string, input: { note?: string }) {
  return run(async (user) => (await requestContractApproval(user, String(id), input)).contractId);
}

export async function decideApprovalAction(
  id: string,
  input: { decision: "APPROVE" | "REJECT"; comment?: string },
) {
  return run(async (user) => (await decideContractApproval(user, String(id), input)).status);
}

export async function setApprovalRuleAction(input: { over: number | null }) {
  return run(async (user) => (await setContractApprovalRule(user, input)).over, ["/settings"]);
}

export async function deleteDraftAction(id: string) {
  return run(async (user) => (await deleteDraft(user, String(id))).id);
}

export async function duplicateContractAction(id: string) {
  return run(async (user) => (await duplicateContract(user, String(id))).id);
}

export async function renewContractAction(id: string, input: { createDeal?: boolean }) {
  return run(
    async (user) => {
      const r = await renewContract(user, String(id), input);
      return { id: r.id, dealId: r.dealId };
    },
    ["/contracts", "/contracts/renewals", "/pipeline"],
  );
}

export async function voidContractAction(id: string, input: { reason: string }) {
  return run(async (user) => (await voidContract(user, String(id), input)).id);
}

export async function terminateContractAction(id: string, input: { reason: string }) {
  return run(
    async (user) => (await terminateContract(user, String(id), input)).id,
    ["/contracts", "/contracts/renewals"],
  );
}

export async function resendLinkAction(id: string, signerId: string) {
  return run(async (user) => (await resendSigningLink(user, String(id), String(signerId))).id);
}

export async function saveTemplateAction(id: string | null, input: { name: string; body: string }) {
  return run(
    async (user) =>
      (id ? await updateTemplate(user, id, input) : await createTemplate(user, input)).id,
    ["/contracts", "/contracts/templates"],
  );
}

export async function archiveTemplateAction(id: string, archived: boolean) {
  return run(
    async (user) => (await setTemplateArchived(user, String(id), !!archived)).id,
    ["/contracts", "/contracts/templates"],
  );
}

export async function saveEmailTemplatesAction(input: Record<string, string>) {
  return run(async (user) => (await saveEmailTemplates(user, input)).id, ["/contracts/templates"]);
}

/** The Brutus summary, loaded after the drawer opens so the page never waits on it. */
export async function contractSummaryAction(id: string, regenerate = false) {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await contractSummary(user, String(id), { regenerate: !!regenerate });
    if (!data) throw new AppError("NOT_FOUND", "That contract isn't available.");
    return { ok: true as const, data };
  } catch (err) {
    return fail(err);
  }
}

/** Public: the signing page has no session; the single-use token is the authority. */
export async function signContractAction(input: {
  token: string;
  signature: string;
  consent: boolean;
}) {
  try {
    const h = await headers();
    const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
    // No revalidatePath here: it would re-render this page as "already signed" and hide the
    // thank-you. The contracts pages are dynamic, so they show the new status anyway.
    const data = await signContract(input, { ip });
    return { ok: true as const, data: { status: data.status } };
  } catch (err) {
    return fail(err);
  }
}
