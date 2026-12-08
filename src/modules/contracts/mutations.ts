import "server-only";

import { randomBytes } from "node:crypto";

import { Role, type Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import { formatterFor, getOrganisationLocale } from "@/lib/organisation";
import { tenantDb } from "@/lib/tenant-db";
import { AppError } from "@/lib/errors";
import { parseInput } from "@/lib/validation";
import { getAdapter } from "@/modules/integrations/registry";
import type { SafeAdapter } from "@/modules/integrations/types";
import { fireContractSigned } from "@/modules/automation/engine";
import { emitWebhookEvent } from "@/modules/webhooks/deliver";
import { createNotifications } from "@/modules/notifications/mutations";
import { contractSigned } from "@/modules/notifications/service";
import type { NotificationDraft } from "@/modules/notifications/types";
import { WON_STAGE } from "@/modules/pipeline/types";
import { annualValueOf } from "@/modules/quotes/service";

import { formatDate } from "@/lib/dates";
import { formatMoney, fromMinorUnits, toMinorUnits } from "@/lib/money";
import { assertCan, assertRole, can } from "@/lib/rbac";
import { createOpportunity } from "@/modules/pipeline/mutations";

import { buildContractEmail, parseEmailTemplates, type ContractEmailKind } from "./emails";
import { appUrl } from "./links";
import { renderContractPdf, stampSignature } from "./pdf";
import {
  approvalState,
  canDo,
  canSendAfterApproval,
  daysUntil,
  decodeSignaturePng,
  extractMergeFields,
  isoDate,
  lifecycleStatus,
  linkExpiry,
  nextSigner,
  parseIsoDate,
  parseAmount,
  reminderDue,
  renderContract,
  renewalMark,
  renewalValues,
  signingState,
  statusAfterSigning,
  storageKeys,
  validateMergeValues,
  type ContractAction,
} from "./service";
import { objectStore, type ObjectStore } from "./storage";
import {
  CONTRACT_APPROVER_ROLES,
  CONTRACT_ROLES,
  approvalRuleSchema,
  decideApprovalSchema,
  requestApprovalSchema,
  REQUIRED_TEMPLATE_FIELDS,
  createContractSchema,
  emailTemplatesSchema,
  reasonSchema,
  renewSchema,
  sendContractSchema,
  signSchema,
  templateSchema,
  updateDraftSchema,
  type MergeValues,
} from "./types";

// contracts module - the checked, validated, audited writes (E7-02 .. E7-05, lifecycle).

type Mailer = Pick<SafeAdapter<"email">, "send">;
type Deps = { store?: ObjectStore; now?: () => Date; email?: Mailer };

const notFound = () => new AppError("NOT_FOUND", "That contract isn't available.");

function mergeOf(json: Prisma.JsonValue): MergeValues {
  if (!json || typeof json !== "object" || Array.isArray(json)) return {};
  return Object.fromEntries(
    Object.entries(json).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])),
  );
}

const ACTION_WORDS: Record<ContractAction, string> = {
  edit: "Only a draft can be edited.",
  delete: "Only a draft can be deleted.",
  duplicate: "This contract can't be copied.",
  generate: "The PDF is fixed once the contract has been sent.",
  send: "This contract has already been sent.",
  void: "Only a contract out for signature can be cancelled.",
  resend: "Links can only be resent while the contract is out for signature.",
  terminate: "Only a signed or active contract can be terminated.",
  renew: "Only a signed, active or expired contract can be renewed.",
};

function assertAction(status: Parameters<typeof canDo>[0], action: ContractAction) {
  if (!canDo(status, action)) throw new AppError("CONFLICT", ACTION_WORDS[action]);
}

/** The organisation's name and BalloAds template choices, for the contract emails. */
async function mailContext(organisationId: string) {
  const org = await platformDb.organisation.findUnique({
    where: { id: organisationId },
    select: { name: true, contractEmailTemplates: true },
  });
  return {
    orgName: org?.name ?? "BalloCRM",
    templates: parseEmailTemplates(org?.contractEmailTemplates ?? null),
  };
}

type MailContext = Awaited<ReturnType<typeof mailContext>>;

async function mail(
  email: Mailer,
  ctx: MailContext,
  kind: ContractEmailKind,
  to: string,
  values: Record<string, string>,
) {
  return email.send(
    buildContractEmail(kind, to, { orgName: ctx.orgName, ...values }, ctx.templates),
  );
}

const signLink = (token: string) => `${appUrl()}/sign/${token}`;
const mailer = (organisationId: string, deps: Deps): Mailer =>
  deps.email ?? getAdapter("email", { organisationId });

/** The template text a contract renders from: its own copy, or the template's for older ones. */
const bodyOf = (c: { body: string | null; template: { body: string } }) =>
  c.body ?? c.template.body;

/**
 * Checks the form values against a template body; returns the parsed columns. The annual value
 * is read in the organisation's currency (E12-16).
 */
function checkValues(body: string, input: MergeValues, currency: string) {
  const fields = extractMergeFields(body);
  const values: MergeValues = Object.fromEntries(fields.map((f) => [f, (input[f] ?? "").trim()]));
  const errors = validateMergeValues(fields, values, currency);
  if (Object.keys(errors).length) {
    throw new AppError("VALIDATION", "Check the highlighted fields.", errors);
  }
  if (REQUIRED_TEMPLATE_FIELDS.some((f) => !fields.includes(f))) {
    throw new AppError("VALIDATION", "This template has no value or dates to save.");
  }
  if (renderContract(body, values, currency).missing.length) {
    throw new AppError("VALIDATION", "Every merge field needs a value.");
  }
  return {
    values,
    annualValue: parseAmount(values.annualValue!, currency)!,
    startDate: parseIsoDate(values.startDate!)!,
    endDate: parseIsoDate(values.endDate!)!,
  };
}

const SAVED = {
  id: true,
  title: true,
  status: true,
  accountId: true,
  opportunityId: true,
  templateId: true,
  annualValue: true,
} satisfies Prisma.ContractSelect;

/** E7-02 / E7-07: a DRAFT contract from a template and the merge form. */
export async function createContract(user: SessionUser, input: unknown) {
  const db = tenantDb(user.organisationId);
  assertRole(user, CONTRACT_ROLES);
  const data = parseInput(createContractSchema, input);
  const [template, account, opportunity] = await Promise.all([
    db.contractTemplate.findUnique({ where: { id: data.templateId } }),
    db.account.findUnique({ where: { id: data.accountId }, select: { id: true, name: true } }),
    data.opportunityId
      ? db.opportunity.findUnique({
          where: { id: data.opportunityId },
          select: {
            id: true,
            accountId: true,
            stage: true,
            // E15-04: a deal whose buyer accepted a quote can have its contract before it is won.
            quotes: {
              where: { status: "ACCEPTED" },
              orderBy: { decidedAt: "desc" },
              take: 1,
              select: { lines: { select: { total: true, setupFee: true, termMonths: true } } },
            },
          },
        })
      : null,
  ]);
  if (!template || template.archivedAt) {
    throw new AppError("VALIDATION", "Pick a template.", { templateId: "Pick a template." });
  }
  if (!account) {
    throw new AppError("VALIDATION", "Pick an account.", { accountId: "Pick an account." });
  }
  if (data.opportunityId) {
    if (
      !opportunity ||
      opportunity.accountId !== account.id ||
      (opportunity.stage !== WON_STAGE && !opportunity.quotes.length)
    ) {
      throw new AppError(
        "VALIDATION",
        "Contracts come from won deals or accepted quotes on the same account.",
      );
    }
  }
  const { currency } = await getOrganisationLocale(user.organisationId);
  const checked = checkValues(template.body, data.values, currency);
  // E15-05: the contract carries the accepted (and, if needed, approved) quote's prices and is
  // never lower than them.
  const accepted = opportunity?.quotes[0];
  if (accepted) {
    const floor = annualValueOf(accepted.lines);
    if (checked.annualValue < floor) {
      const message = `The annual value can't be lower than the accepted quote's ${formatMoney(floor, currency)}.`;
      throw new AppError("VALIDATION", message, { annualValue: message });
    }
  }
  const title = data.title || `${account.name} - ${template.name}`;
  return withAudit(
    {
      actor: user,
      entity: "Contract",
      entityId: (c: { id: string }) => c.id,
      action: "CREATE",
      after: (c: unknown) => c,
    },
    () =>
      db.contract.create({
        data: {
          accountId: account.id,
          opportunityId: opportunity?.id ?? null,
          templateId: template.id,
          title,
          status: "DRAFT",
          annualValue: checked.annualValue,
          startDate: checked.startDate,
          endDate: checked.endDate,
          mergeData: checked.values,
          body: template.body,
          templateVersion: template.version,
        },
        select: SAVED,
      }),
  );
}

/** Edit a draft's title and form values. The PDF is made again from the new text. */
export async function updateDraft(user: SessionUser, id: string, input: unknown) {
  const db = tenantDb(user.organisationId);
  assertRole(user, CONTRACT_ROLES);
  const data = parseInput(updateDraftSchema, input);
  const c = await db.contract.findUnique({
    where: { id: String(id) },
    include: { template: { select: { body: true } } },
  });
  if (!c) throw notFound();
  assertAction(c.status, "edit");
  const { currency } = await getOrganisationLocale(user.organisationId);
  const checked = checkValues(bodyOf(c), data.values, currency);
  return withAudit(
    {
      actor: user,
      entity: "Contract",
      entityId: c.id,
      action: "UPDATE",
      before: { title: c.title, values: c.mergeData, pdfKey: c.pdfKey },
      after: { title: data.title || c.title, values: checked.values, pdfKey: null },
    },
    () =>
      db.$transaction(async (tx) => {
        // A changed draft needs approval again: an open or given approval no longer counts.
        await tx.contractApproval.updateMany({
          where: { contractId: c.id, status: { in: ["PENDING", "APPROVED"] } },
          data: {
            status: "REJECTED",
            comment: "Withdrawn: the draft was changed.",
            decidedAt: new Date(),
          },
        });
        return tx.contract.update({
          where: { id: c.id },
          data: {
            title: data.title || c.title,
            annualValue: checked.annualValue,
            startDate: checked.startDate,
            endDate: checked.endDate,
            mergeData: checked.values,
            pdfKey: null,
          },
          select: SAVED,
        });
      }),
  );
}

/** Delete a draft. Nothing has been sent, so nothing else changes. */
export async function deleteDraft(user: SessionUser, id: string) {
  const db = tenantDb(user.organisationId);
  assertRole(user, CONTRACT_ROLES);
  const c = await db.contract.findUnique({
    where: { id: String(id) },
    select: { id: true, title: true, status: true, accountId: true },
  });
  if (!c) throw notFound();
  assertAction(c.status, "delete");
  return withAudit(
    { actor: user, entity: "Contract", entityId: c.id, action: "DELETE", before: c },
    () => db.contract.delete({ where: { id: c.id }, select: { id: true } }),
  );
}

/** A new draft with the same template, account and terms. */
export async function duplicateContract(user: SessionUser, id: string) {
  const db = tenantDb(user.organisationId);
  assertRole(user, CONTRACT_ROLES);
  const c = await db.contract.findUnique({
    where: { id: String(id) },
    include: { template: { select: { body: true, version: true } } },
  });
  if (!c) throw notFound();
  return withAudit(
    {
      actor: user,
      entity: "Contract",
      entityId: (x: { id: string }) => x.id,
      action: "CREATE",
      after: (x: unknown) => ({ ...(x as object), copiedFrom: c.id }),
    },
    () =>
      db.contract.create({
        data: {
          accountId: c.accountId,
          templateId: c.templateId,
          title: `Copy of ${c.title}`.slice(0, 160),
          status: "DRAFT",
          annualValue: c.annualValue,
          startDate: c.startDate,
          endDate: c.endDate,
          mergeData: mergeOf(c.mergeData),
          body: bodyOf(c),
          templateVersion: c.templateVersion ?? c.template.version,
        },
        select: SAVED,
      }),
  );
}

/** The renewal's title: "<title> - renewal 2028", replacing an earlier renewal year. */
export function renewalTitle(title: string, start: Date): string {
  const base = title.replace(/ - renewal \d{4}$/, "");
  return `${base} - renewal ${start.getUTCFullYear()}`.slice(0, 160);
}

/**
 * Renew: a draft that starts the day after this one ends, for the same length and terms, linked
 * back to it. Optionally a renewal deal in the pipeline too, closing on the old end date.
 */
export async function renewContract(user: SessionUser, id: string, input: unknown = {}) {
  const db = tenantDb(user.organisationId);
  assertRole(user, CONTRACT_ROLES);
  const { createDeal } = parseInput(renewSchema, input);
  const c = await db.contract.findUnique({
    where: { id: String(id) },
    include: {
      template: { select: { body: true, version: true } },
      renewal: { select: { id: true } },
      opportunity: { select: { productCodes: true } },
    },
  });
  if (!c) throw notFound();
  assertAction(c.status, "renew");
  if (c.renewal) {
    throw new AppError(
      "CONFLICT",
      "This contract already has a renewal. Open it from the contract.",
    );
  }
  const values = renewalValues(mergeOf(c.mergeData), c);
  const start = parseIsoDate(values.startDate!)!;
  const end = parseIsoDate(values.endDate!)!;

  let opportunityId: string | null = null;
  if (createDeal && can(user, "records.edit")) {
    const account = await db.account.findUnique({
      where: { id: c.accountId },
      select: { name: true },
    });
    const deal = await createOpportunity(user, {
      accountId: c.accountId,
      name: `${account?.name ?? c.title} renewal ${start.getUTCFullYear()}`.slice(0, 120),
      amount: String(
        fromMinorUnits(c.annualValue, (await getOrganisationLocale(user.organisationId)).currency),
      ),
      closeDate: isoDate(c.endDate),
      productCodes: c.opportunity?.productCodes ?? [],
    });
    opportunityId = deal.id;
  }

  const saved = await withAudit(
    {
      actor: user,
      entity: "Contract",
      entityId: (x: { id: string }) => x.id,
      action: "CREATE",
      after: (x: unknown) => ({ ...(x as object), renews: c.id }),
    },
    () =>
      db.contract.create({
        data: {
          accountId: c.accountId,
          templateId: c.templateId,
          renewedFromId: c.id,
          title: renewalTitle(c.title, start),
          status: "DRAFT",
          annualValue: c.annualValue,
          startDate: start,
          endDate: end,
          mergeData: values,
          body: bodyOf(c),
          templateVersion: c.templateVersion ?? c.template.version,
        },
        select: SAVED,
      }),
  );
  return { ...saved, dealId: opportunityId };
}

/** E7-03: render the PDF, store it, save its key. A storage failure changes nothing. */
export async function generateContractPdf(user: SessionUser, id: string, deps: Deps = {}) {
  const db = tenantDb(user.organisationId);
  assertRole(user, CONTRACT_ROLES);
  const store = deps.store ?? objectStore;
  const contract = await db.contract.findUnique({
    where: { id: String(id) },
    include: { template: { select: { body: true } } },
  });
  if (!contract) throw notFound();
  assertAction(contract.status, "generate");
  const { currency } = await getOrganisationLocale(user.organisationId);
  const { text } = renderContract(bodyOf(contract), mergeOf(contract.mergeData), currency);
  const pdf = await renderContractPdf({
    title: contract.title,
    text,
    reference: `Contract ${contract.id}`,
    issuer: (await mailContext(user.organisationId)).orgName,
  });
  const key = storageKeys.pdf(contract.id);
  await store.put(key, pdf, "application/pdf");
  return withAudit(
    {
      actor: user,
      entity: "Contract",
      entityId: contract.id,
      action: "UPDATE",
      before: { pdfKey: contract.pdfKey },
      after: { pdfKey: key },
    },
    () =>
      db.contract.update({
        where: { id: contract.id },
        data: { pdfKey: key },
        select: { id: true, pdfKey: true },
      }),
  );
}

export const newToken = () => randomBytes(24).toString("base64url");

/**
 * E7-04: signers with single-use tokens, status SENT. Signers sign in order: only the first is
 * emailed now; each next one is emailed when the one before has signed.
 */
export async function sendContract(user: SessionUser, id: string, input: unknown, deps: Deps = {}) {
  const db = tenantDb(user.organisationId);
  assertRole(user, CONTRACT_ROLES);
  const now = (deps.now ?? (() => new Date()))();
  const { signers } = parseInput(sendContractSchema, input);
  const contract = await db.contract.findUnique({
    where: { id: String(id) },
    include: { account: { select: { name: true } } },
  });
  if (!contract) throw notFound();
  assertAction(contract.status, "send");
  const approval = await approvalOf(db, user.organisationId, contract);
  if (!canSendAfterApproval(approval)) {
    throw new AppError(
      "CONFLICT",
      approval === "PENDING"
        ? "This contract is waiting for a manager's approval."
        : "This contract needs a manager's approval before it is sent.",
    );
  }
  if (!contract.pdfKey) {
    throw new AppError("CONFLICT", "Generate the PDF before sending it for signature.");
  }

  const rows = signers.map((s, i) => ({
    ...s,
    order: i + 1,
    token: newToken(),
    sentAt: i === 0 ? now : null,
    expiresAt: i === 0 ? linkExpiry(now) : null,
  }));
  const first = rows[0]!;
  const ctx = await mailContext(user.organisationId);
  const res = await mail(mailer(user.organisationId, deps), ctx, "signRequest", first.email, {
    recipientName: first.name,
    contractTitle: contract.title,
    accountName: contract.account.name,
    actionUrl: signLink(first.token),
    expiresOn: (await formatterFor(user.organisationId)).date(first.expiresAt!),
  });
  if (!res.ok) {
    throw new AppError(
      "INTERNAL",
      `The signing email to ${first.email} couldn't be sent. The contract is still a draft; try again.`,
    );
  }

  return withAudit(
    {
      actor: user,
      entity: "Contract",
      entityId: contract.id,
      action: "UPDATE",
      before: { status: contract.status },
      after: {
        status: "SENT",
        signers: rows.map(({ name, email: e, order }) => ({ name, email: e, order })),
      },
    },
    () =>
      db.$transaction(async (tx) => {
        await tx.signer.createMany({
          data: rows.map((r) => ({ ...r, contractId: contract.id })),
        });
        return tx.contract.update({
          where: { id: contract.id },
          data: { status: "SENT", sentById: user.id },
          select: { id: true, status: true },
        });
      }),
  );
}

/** A new link for a signer whose turn it is (lost email, expired link). The old link stops. */
export async function resendSigningLink(
  user: SessionUser,
  id: string,
  signerId: string,
  deps: Deps = {},
) {
  const db = tenantDb(user.organisationId);
  assertRole(user, CONTRACT_ROLES);
  const now = (deps.now ?? (() => new Date()))();
  const c = await db.contract.findUnique({
    where: { id: String(id) },
    include: { signers: true, account: { select: { name: true } } },
  });
  if (!c) throw notFound();
  assertAction(c.status, "resend");
  const s = c.signers.find((x) => x.id === String(signerId));
  if (!s) throw new AppError("NOT_FOUND", "That signer isn't on this contract.");
  const state = signingState(s, c.status, c.signers, now);
  if (state === "used") throw new AppError("CONFLICT", `${s.name} has already signed.`);
  if (state === "waiting") {
    throw new AppError(
      "CONFLICT",
      `It isn't ${s.name}'s turn yet: an earlier signer hasn't signed.`,
    );
  }
  const token = newToken();
  const expiresAt = linkExpiry(now);
  const res = await mail(
    mailer(user.organisationId, deps),
    await mailContext(user.organisationId),
    "signRequest",
    s.email,
    {
      recipientName: s.name,
      contractTitle: c.title,
      accountName: c.account.name,
      actionUrl: signLink(token),
      expiresOn: (await formatterFor(user.organisationId)).date(expiresAt),
    },
  );
  if (!res.ok)
    throw new AppError("INTERNAL", `The email to ${s.email} couldn't be sent. Try again.`);
  return withAudit(
    {
      actor: user,
      entity: "Contract",
      entityId: c.id,
      action: "UPDATE",
      after: { resentTo: s.email },
    },
    () =>
      db.signer.update({
        where: { id: s.id },
        data: { token, sentAt: now, expiresAt, remindedAt: null, reminderCount: 0 },
        select: { id: true },
      }),
  );
}

/** Cancel a contract that is out for signature. Every open link stops; waiting signers are told. */
export async function voidContract(user: SessionUser, id: string, input: unknown, deps: Deps = {}) {
  const db = tenantDb(user.organisationId);
  assertRole(user, CONTRACT_ROLES);
  const now = (deps.now ?? (() => new Date()))();
  const { reason } = parseInput(reasonSchema, input);
  const c = await db.contract.findUnique({
    where: { id: String(id) },
    include: { signers: true, account: { select: { name: true } } },
  });
  if (!c) throw notFound();
  assertAction(c.status, "void");
  const saved = await withAudit(
    {
      actor: user,
      entity: "Contract",
      entityId: c.id,
      action: "UPDATE",
      before: { status: c.status },
      after: { status: "VOIDED", reason },
    },
    () =>
      db.contract.update({
        where: { id: c.id },
        data: { status: "VOIDED", voidedAt: now, voidReason: reason },
        select: { id: true, status: true },
      }),
  );
  // Only people who were emailed and haven't signed hear about it; a failed email is logged.
  const ctx = await mailContext(user.organisationId);
  const email = mailer(user.organisationId, deps);
  for (const s of c.signers.filter((x) => x.sentAt && !x.signedAt)) {
    await mail(email, ctx, "voided", s.email, {
      recipientName: s.name,
      contractTitle: c.title,
      accountName: c.account.name,
      reason,
    });
  }
  return saved;
}

/** End a signed or live contract early, with the reason. */
export async function terminateContract(
  user: SessionUser,
  id: string,
  input: unknown,
  deps: Deps = {},
) {
  const db = tenantDb(user.organisationId);
  assertRole(user, CONTRACT_ROLES);
  const now = (deps.now ?? (() => new Date()))();
  const { reason } = parseInput(reasonSchema, input);
  const c = await db.contract.findUnique({
    where: { id: String(id) },
    select: { id: true, status: true },
  });
  if (!c) throw notFound();
  assertAction(c.status, "terminate");
  return withAudit(
    {
      actor: user,
      entity: "Contract",
      entityId: c.id,
      action: "UPDATE",
      before: { status: c.status },
      after: { status: "TERMINATED", reason },
    },
    () =>
      db.contract.update({
        where: { id: c.id },
        data: { status: "TERMINATED", terminatedAt: now, terminationReason: reason },
        select: { id: true, status: true },
      }),
  );
}

/** E7-05: one signature through a public link. The token works once, in signing order. */
export async function signContract(input: unknown, meta: { ip: string | null }, deps: Deps = {}) {
  const store = deps.store ?? objectStore;
  const now = (deps.now ?? (() => new Date()))();
  const data = parseInput(signSchema, input);
  const png = decodeSignaturePng(data.signature);
  if (!png) {
    throw new AppError("VALIDATION", "Add a signature to continue.", {
      signature: "Add a signature to continue.",
    });
  }

  // The token is the secret and is unique across the platform: it names the organisation.
  const signer = await platformDb.signer.findUnique({ where: { token: data.token } });
  if (!signer) throw new AppError("NOT_FOUND", "This signing link isn't valid.");
  const db = tenantDb(signer.organisationId);

  const result = await db.$transaction(
    async (tx) => {
      // One signature at a time per contract, so two signers never overwrite each other's stamp.
      await tx.$queryRaw`SELECT id FROM "Contract" WHERE id = ${signer.contractId} FOR UPDATE`;
      const current = await tx.signer.findUniqueOrThrow({ where: { id: signer.id } });
      const contract = await tx.contract.findUniqueOrThrow({
        where: { id: signer.contractId },
        include: { signers: true, account: { select: { name: true, ownerId: true } } },
      });
      const state = signingState(current, contract.status, contract.signers, now);
      if (state === "used") {
        throw new AppError("CONFLICT", "This link has already been used to sign.");
      }
      if (state === "waiting") {
        throw new AppError(
          "CONFLICT",
          "It isn't your turn to sign yet. You'll get an email when it is.",
        );
      }
      if (state === "expired") {
        throw new AppError(
          "CONFLICT",
          "This signing link has expired. Ask the sender for a new one.",
        );
      }
      if (state === "closed" || !contract.pdfKey) {
        throw new AppError("CONFLICT", "This contract is no longer open for signing.");
      }

      const base = await store.get(contract.signedPdfKey ?? contract.pdfKey);
      const stamped = await stampSignature(base, {
        png,
        name: current.name,
        email: current.email,
        signedAt: now,
        timeZone: (await getOrganisationLocale(contract.organisationId)).timeZone,
        ip: meta.ip,
        order: current.order,
        firstSignature: !contract.signedPdfKey,
      });
      const signatureKey = storageKeys.signature(contract.id, current.id);
      await store.put(signatureKey, png, "image/png");
      await store.put(storageKeys.signed(contract.id), stamped, "application/pdf");

      const signers = contract.signers.map((s) =>
        s.id === current.id ? { ...s, signedAt: now } : s,
      );
      const status = statusAfterSigning(signers);
      const claimed = await tx.signer.updateMany({
        where: { id: current.id, signedAt: null },
        data: { signedAt: now, signatureKey, ip: meta.ip },
      });
      if (claimed.count !== 1) {
        throw new AppError("CONFLICT", "This link has already been used to sign.");
      }
      // The next signer's turn: their link starts now.
      const next = nextSigner(signers);
      if (next) {
        await tx.signer.update({
          where: { id: next.id },
          data: { sentAt: now, expiresAt: linkExpiry(now) },
        });
      }
      await tx.contract.update({
        where: { id: contract.id },
        data: { status, signedPdfKey: storageKeys.signed(contract.id) },
      });
      return {
        contractId: contract.id,
        status,
        before: contract.status,
        signerName: current.name,
        title: contract.title,
        accountName: contract.account.name,
        accountOwnerId: contract.account.ownerId,
        sentById: contract.sentById,
        next: next ? { name: next.name, email: next.email, token: next.token } : null,
        everyone: signers.map((s) => ({ name: s.name, email: s.email, token: s.token })),
      };
    },
    { timeout: 30_000, maxWait: 10_000 },
  );

  await withAudit(
    {
      actor: null,
      organisationId: signer.organisationId,
      entity: "Contract",
      entityId: result.contractId,
      action: "UPDATE",
      before: { status: result.before },
      after: { status: result.status, signedBy: result.signerName },
    },
    async () => result,
  );

  // Emails after the commit; a failed one is logged by the adapter and changes nothing here.
  const ctx = await mailContext(signer.organisationId);
  const email = mailer(signer.organisationId, deps);
  const common = { contractTitle: result.title, accountName: result.accountName };
  if (result.next) {
    await mail(email, ctx, "signRequest", result.next.email, {
      ...common,
      recipientName: result.next.name,
      actionUrl: signLink(result.next.token),
      expiresOn: (await formatterFor(signer.organisationId)).date(linkExpiry(now)),
    });
  }
  if (result.status === "SIGNED" && result.before !== "SIGNED") {
    for (const s of result.everyone) {
      await mail(email, ctx, "signedCopy", s.email, {
        ...common,
        recipientName: s.name,
        actionUrl: `${signLink(s.token)}/pdf`,
      });
    }
    // The signer has no account, so there is no actor to leave out.
    await createNotifications(
      signer.organisationId,
      contractSigned(
        { id: result.contractId, title: result.title, accountName: result.accountName },
        { accountOwnerId: result.accountOwnerId, sentById: result.sentById },
      ),
      null,
    );
    await fireContractSigned(signer.organisationId, result.contractId);
    await emitWebhookEvent(signer.organisationId, "contract.signed", {
      kind: "contract",
      id: result.contractId,
    });
  }
  return { status: result.status, contractId: result.contractId, title: result.title };
}

/** The signing page was opened: the first time is kept, for the sender's activity list. */
export async function recordSigningView(token: string, now = new Date()) {
  if (!/^[\w-]{20,100}$/.test(token)) return;
  await platformDb.signer.updateMany({
    where: { token, viewedAt: null },
    data: { viewedAt: now },
  });
}

// ---------- Scheduled: lifecycle, reminders, renewal emails ----------

/**
 * Moves contracts on by their dates: signed -> active on the start date, signed or active ->
 * expired after the end date. Audited with no actor. Safe to run any number of times.
 */
export async function syncContractLifecycle(organisationId: string, now = new Date()) {
  const db = tenantDb(organisationId);
  const due = await db.contract.findMany({
    where: {
      status: { in: ["SIGNED", "ACTIVE"] },
      OR: [{ startDate: { lte: now }, status: "SIGNED" }, { endDate: { lt: now } }],
    },
    select: { id: true, status: true, startDate: true, endDate: true },
  });
  let changed = 0;
  for (const c of due) {
    const next = lifecycleStatus(c, now);
    if (!next) continue;
    const moved = await db.contract.updateMany({
      where: { id: c.id, status: c.status },
      data: { status: next },
    });
    if (moved.count !== 1) continue;
    changed += 1;
    await withAudit(
      {
        actor: null,
        organisationId,
        entity: "Contract",
        entityId: c.id,
        action: "UPDATE",
        before: { status: c.status },
        after: { status: next, by: "schedule" },
      },
      async () => null,
    );
  }
  return { changed };
}

/** Emails a reminder to each signer whose turn it is and who hasn't signed for a few days. */
export async function sendSigningReminders(
  organisationId: string,
  now = new Date(),
  deps: Deps = {},
) {
  const db = tenantDb(organisationId);
  const waiting = await db.signer.findMany({
    where: {
      signedAt: null,
      sentAt: { not: null },
      contract: { status: { in: ["SENT", "PARTIALLY_SIGNED"] } },
    },
    include: { contract: { select: { title: true, account: { select: { name: true } } } } },
  });
  const due = waiting.filter((s) => reminderDue(s, now));
  if (!due.length) return { sent: 0 };
  const ctx = await mailContext(organisationId);
  const email = mailer(organisationId, deps);
  let sent = 0;
  for (const s of due) {
    const res = await mail(email, ctx, "reminder", s.email, {
      recipientName: s.name,
      contractTitle: s.contract.title,
      accountName: s.contract.account.name,
      actionUrl: signLink(s.token),
      expiresOn: s.expiresAt ? (await formatterFor(organisationId)).date(s.expiresAt) : "",
    });
    if (!res.ok) continue;
    await db.signer.update({
      where: { id: s.id },
      data: { remindedAt: now, reminderCount: { increment: 1 } },
    });
    sent += 1;
  }
  return { sent };
}

/** Emails the account owner once at each 90/60/30 mark before a live contract ends. */
export async function sendRenewalEmails(organisationId: string, now = new Date(), deps: Deps = {}) {
  const db = tenantDb(organisationId);
  const live = await db.contract.findMany({
    where: {
      status: { in: ["SIGNED", "ACTIVE"] },
      renewal: null,
      endDate: { gte: now, lte: new Date(now.getTime() + 91 * 86_400_000) },
    },
    select: {
      id: true,
      title: true,
      endDate: true,
      renewalNotifiedMark: true,
      account: { select: { name: true, owner: { select: { name: true, email: true } } } },
    },
  });
  let sent = 0;
  let ctx: MailContext | null = null;
  for (const c of live) {
    const days = daysUntil(c.endDate, now);
    const mark = renewalMark(days);
    if (mark === null || (c.renewalNotifiedMark !== null && c.renewalNotifiedMark <= mark))
      continue;
    const owner = c.account.owner;
    if (owner?.email) {
      ctx ??= await mailContext(organisationId);
      const res = await mail(mailer(organisationId, deps), ctx, "renewalDue", owner.email, {
        recipientName: owner.name,
        contractTitle: c.title,
        accountName: c.account.name,
        actionUrl: `${appUrl()}/contracts?open=${c.id}`,
        endsOn: formatDate(c.endDate, { timeZone: "UTC" }),
        daysLeft: String(days),
      });
      if (!res.ok) continue;
      sent += 1;
    }
    await db.contract.update({ where: { id: c.id }, data: { renewalNotifiedMark: mark } });
  }
  return { sent };
}

/** The contract part of the nightly job. Never throws: a failure is reported and retried. */
export async function runContractJobs(organisationId: string, now = new Date(), deps: Deps = {}) {
  const out = { lifecycle: 0, reminders: 0, renewalEmails: 0 };
  try {
    out.lifecycle = (await syncContractLifecycle(organisationId, now)).changed;
    out.reminders = (await sendSigningReminders(organisationId, now, deps)).sent;
    out.renewalEmails = (await sendRenewalEmails(organisationId, now, deps)).sent;
  } catch (err) {
    process.stderr.write(`[jobs] contracts failed: ${String(err)}\n`);
  }
  return out;
}

// ---------- Templates (Settings) ----------

function checkTemplateBody(body: string) {
  const fields = extractMergeFields(body);
  const missing = REQUIRED_TEMPLATE_FIELDS.filter((f) => !fields.includes(f));
  if (missing.length) {
    const msg = `The template must use ${missing.map((f) => `{{${f}}}`).join(", ")}: they set the contract's value and dates.`;
    throw new AppError("VALIDATION", msg, { body: msg });
  }
}

export async function createTemplate(user: SessionUser, input: unknown) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "admin.manage");
  const data = parseInput(templateSchema, input);
  checkTemplateBody(data.body);
  return withAudit(
    {
      actor: user,
      entity: "ContractTemplate",
      entityId: (t: { id: string }) => t.id,
      action: "CREATE",
      after: (t: unknown) => t,
    },
    () =>
      db.contractTemplate.create({
        data: { name: data.name, body: data.body },
        select: { id: true, name: true, version: true },
      }),
  );
}

/** Saving a changed text makes a new version; contracts already made keep their own copy. */
export async function updateTemplate(user: SessionUser, id: string, input: unknown) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "admin.manage");
  const data = parseInput(templateSchema, input);
  checkTemplateBody(data.body);
  const t = await db.contractTemplate.findUnique({ where: { id: String(id) } });
  if (!t) throw new AppError("NOT_FOUND", "That template isn't available.");
  const changed = t.body !== data.body;
  return withAudit(
    {
      actor: user,
      entity: "ContractTemplate",
      entityId: t.id,
      action: "UPDATE",
      before: { name: t.name, version: t.version },
      after: { name: data.name, version: changed ? t.version + 1 : t.version },
    },
    () =>
      db.contractTemplate.update({
        where: { id: t.id },
        data: { name: data.name, body: data.body, version: changed ? { increment: 1 } : undefined },
        select: { id: true, name: true, version: true },
      }),
  );
}

export async function setTemplateArchived(user: SessionUser, id: string, archived: boolean) {
  const db = tenantDb(user.organisationId);
  assertCan(user, "admin.manage");
  const t = await db.contractTemplate.findUnique({ where: { id: String(id) } });
  if (!t) throw new AppError("NOT_FOUND", "That template isn't available.");
  return withAudit(
    {
      actor: user,
      entity: "ContractTemplate",
      entityId: t.id,
      action: "UPDATE",
      before: { archived: !!t.archivedAt },
      after: { archived },
    },
    () =>
      db.contractTemplate.update({
        where: { id: t.id },
        data: { archivedAt: archived ? new Date() : null },
        select: { id: true },
      }),
  );
}

/** Which BalloAds email template each contract email uses; blank uses the built-in design. */
export async function saveEmailTemplates(user: SessionUser, input: unknown) {
  assertCan(user, "admin.manage");
  const raw = parseInput(emailTemplatesSchema, input);
  const clean = parseEmailTemplates(raw);
  const before = await platformDb.organisation.findUnique({
    where: { id: user.organisationId },
    select: { contractEmailTemplates: true },
  });
  return withAudit(
    {
      actor: user,
      entity: "Organisation",
      entityId: user.organisationId,
      action: "UPDATE",
      before: { contractEmailTemplates: before?.contractEmailTemplates ?? null },
      after: { contractEmailTemplates: clean },
    },
    () =>
      platformDb.organisation.update({
        where: { id: user.organisationId },
        data: { contractEmailTemplates: clean },
        select: { id: true },
      }),
  );
}

// ---------- Approval before sending ----------

type Tenant = ReturnType<typeof tenantDb>;

async function approvalRule(organisationId: string): Promise<number | null> {
  const org = await platformDb.organisation.findUnique({
    where: { id: organisationId },
    select: { contractApprovalOver: true },
  });
  return org?.contractApprovalOver ?? null;
}

async function approvalOf(
  db: Tenant,
  organisationId: string,
  c: { id: string; annualValue: number },
) {
  const latest = await db.contractApproval.findFirst({
    where: { contractId: c.id },
    orderBy: { createdAt: "desc" },
    select: { status: true },
  });
  return approvalState(c, await approvalRule(organisationId), latest);
}

/** Ask a manager to approve a draft before it is sent. Every other manager and admin is told. */
export async function requestContractApproval(user: SessionUser, id: string, input: unknown) {
  const db = tenantDb(user.organisationId);
  assertRole(user, CONTRACT_ROLES);
  const { note } = parseInput(requestApprovalSchema, input);
  const c = await db.contract.findUnique({
    where: { id: String(id) },
    include: { account: { select: { name: true } } },
  });
  if (!c) throw notFound();
  if (c.status !== "DRAFT")
    throw new AppError("CONFLICT", "Only a draft can be sent for approval.");
  const state = await approvalOf(db, user.organisationId, c);
  if (state === "PENDING")
    throw new AppError("CONFLICT", "This contract is already waiting for approval.");
  if (state === "APPROVED")
    throw new AppError("CONFLICT", "This contract is already approved: send it.");
  const approval = await withAudit(
    {
      actor: user,
      entity: "ContractApproval",
      entityId: (a: { id: string }) => a.id,
      action: "CREATE",
      after: (a: Record<string, unknown>) => a,
    },
    () =>
      db.contractApproval.create({
        data: { contractId: c.id, requestedById: user.id, note: note || null },
        select: { id: true, contractId: true, note: true, status: true },
      }),
  );
  const approvers = await db.membership.findMany({
    where: { role: { in: [...CONTRACT_APPROVER_ROLES] }, active: true, userId: { not: user.id } },
    select: { userId: true },
  });
  const drafts: NotificationDraft[] = approvers.map((m) => ({
    userId: m.userId,
    kind: "APPROVAL_REQUESTED",
    title: `Approve contract "${c.title}"?`,
    body: `${user.name ?? "A colleague"} asks you to approve the ${c.account.name} contract before it is sent${note ? `: ${note}` : "."}`,
    href: `/contracts?open=${c.id}`,
  }));
  await createNotifications(user.organisationId, drafts, user.id);
  return { id: approval.id, contractId: c.id };
}

/** A manager or admin approves or rejects someone else's request. The requester is told. */
export async function decideContractApproval(user: SessionUser, id: string, input: unknown) {
  const db = tenantDb(user.organisationId);
  assertRole(user, CONTRACT_APPROVER_ROLES);
  const { decision, comment } = parseInput(decideApprovalSchema, input);
  const c = await db.contract.findUnique({
    where: { id: String(id) },
    select: { id: true, title: true, status: true },
  });
  if (!c) throw notFound();
  const pending = await db.contractApproval.findFirst({
    where: { contractId: c.id, status: "PENDING" },
    orderBy: { createdAt: "desc" },
  });
  if (c.status !== "DRAFT" || !pending) {
    throw new AppError("CONFLICT", "This contract is not waiting for approval.");
  }
  if (pending.requestedById === user.id) {
    throw new AppError("FORBIDDEN", "You can't approve your own request. Ask another manager.");
  }
  const approve = decision === "APPROVE";
  await withAudit(
    {
      actor: user,
      entity: "ContractApproval",
      entityId: pending.id,
      action: "UPDATE",
      before: { status: "PENDING" },
      after: { status: approve ? "APPROVED" : "REJECTED", comment: comment || null },
    },
    async () => {
      // A guarded update, so two managers deciding at once cannot both win.
      const claimed = await db.contractApproval.updateMany({
        where: { id: pending.id, status: "PENDING" },
        data: {
          status: approve ? "APPROVED" : "REJECTED",
          decidedById: user.id,
          comment: comment || null,
          decidedAt: new Date(),
        },
      });
      if (claimed.count !== 1) throw new AppError("CONFLICT", "Someone else has just decided.");
      return claimed;
    },
  );
  await createNotifications(
    user.organisationId,
    [
      {
        userId: pending.requestedById,
        kind: "INSIGHT",
        title: approve ? `Contract "${c.title}" approved` : `Contract "${c.title}" rejected`,
        body: approve
          ? `${user.name ?? "A manager"} approved it${comment ? `: ${comment}` : ""}. You can send it for signature now.`
          : `${user.name ?? "A manager"} rejected it: ${comment}`,
        href: `/contracts?open=${c.id}`,
      },
    ],
    user.id,
  );
  return { id: c.id, status: approve ? ("APPROVED" as const) : ("REJECTED" as const) };
}

/** Settings: the annual value (major units) from which contracts need approval; null is off. */
export async function setContractApprovalRule(user: SessionUser, input: unknown) {
  assertRole(user, [Role.ADMIN]);
  const { over } = parseInput(approvalRuleSchema, input);
  const { currency } = await getOrganisationLocale(user.organisationId);
  const minor = over === null ? null : toMinorUnits(over, currency);
  const before = await approvalRule(user.organisationId);
  await withAudit(
    {
      actor: user,
      entity: "Organisation",
      entityId: user.organisationId,
      action: "UPDATE",
      before: { contractApprovalOver: before },
      after: { contractApprovalOver: minor },
    },
    () =>
      tenantDb(user.organisationId).organisation.update({
        where: { id: user.organisationId },
        data: { contractApprovalOver: minor },
        select: { id: true },
      }),
  );
  return { over: minor };
}
