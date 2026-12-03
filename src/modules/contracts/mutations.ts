import "server-only";

import { randomBytes } from "node:crypto";

import type { Prisma } from "@prisma/client";

import { withAudit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth";
import { db as platformDb } from "@/lib/db";
import { tenantDb } from "@/lib/tenant-db";
import { AppError } from "@/lib/errors";
import { formatZMW } from "@/lib/money";
import { assertRole } from "@/lib/rbac";
import { parseInput } from "@/lib/validation";
import { getAdapter } from "@/modules/integrations/registry";
import type { SafeAdapter } from "@/modules/integrations/types";
import { fireContractSigned } from "@/modules/automation/engine";
import { emitWebhookEvent } from "@/modules/webhooks/deliver";
import { createNotifications } from "@/modules/notifications/mutations";
import { contractSigned } from "@/modules/notifications/service";
import { annualValueOf } from "@/modules/quotes/service";

import { appUrl } from "./links";
import { renderContractPdf, stampSignature } from "./pdf";
import {
  decodeSignaturePng,
  extractMergeFields,
  parseIsoDate,
  parseKwacha,
  renderContract,
  statusAfterSigning,
  storageKeys,
  tokenState,
  validateMergeValues,
} from "./service";
import { objectStore, type ObjectStore } from "./storage";
import {
  CONTRACT_ROLES,
  REQUIRED_TEMPLATE_FIELDS,
  createContractSchema,
  sendContractSchema,
  signSchema,
  type MergeValues,
} from "./types";

// contracts module - the checked, validated, audited writes (E7-02 .. E7-05).

type Deps = { store?: ObjectStore; now?: () => Date };

const notFound = () => new AppError("NOT_FOUND", "That contract isn't available.");

function mergeOf(json: Prisma.JsonValue): MergeValues {
  if (!json || typeof json !== "object" || Array.isArray(json)) return {};
  return Object.fromEntries(
    Object.entries(json).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])),
  );
}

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
  if (!template) {
    throw new AppError("VALIDATION", "Pick a template.", { templateId: "Pick a template." });
  }
  if (!account) {
    throw new AppError("VALIDATION", "Pick an account.", { accountId: "Pick an account." });
  }
  if (data.opportunityId) {
    if (
      !opportunity ||
      opportunity.accountId !== account.id ||
      (opportunity.stage !== "CLOSED_WON" && !opportunity.quotes.length)
    ) {
      throw new AppError(
        "VALIDATION",
        "Contracts come from won deals or accepted quotes on the same account.",
      );
    }
  }

  const fields = extractMergeFields(template.body);
  const values: MergeValues = Object.fromEntries(
    fields.map((f) => [f, (data.values[f] ?? "").trim()]),
  );
  const errors = validateMergeValues(fields, values);
  if (Object.keys(errors).length) {
    throw new AppError("VALIDATION", "Check the highlighted fields.", errors);
  }
  if (REQUIRED_TEMPLATE_FIELDS.some((f) => !fields.includes(f))) {
    throw new AppError("VALIDATION", "This template has no value or dates to save.");
  }
  if (renderContract(template.body, values).missing.length) {
    throw new AppError("VALIDATION", "Every merge field needs a value.");
  }
  // E15-05: the contract carries the accepted (and, if needed, approved) quote's prices and is
  // never lower than them.
  const accepted = opportunity?.quotes[0];
  if (accepted) {
    const floor = annualValueOf(accepted.lines);
    if ((parseKwacha(values.annualValue!) ?? 0) < floor) {
      const message = `The annual value can't be lower than the accepted quote's ${formatZMW(floor)}.`;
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
          annualValue: parseKwacha(values.annualValue!)!,
          startDate: parseIsoDate(values.startDate!)!,
          endDate: parseIsoDate(values.endDate!)!,
          mergeData: values,
        },
        select: {
          id: true,
          title: true,
          status: true,
          accountId: true,
          opportunityId: true,
          templateId: true,
          annualValue: true,
        },
      }),
  );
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
  if (contract.status !== "DRAFT") {
    throw new AppError("CONFLICT", "The PDF is fixed once the contract has been sent.");
  }
  const { text } = renderContract(contract.template.body, mergeOf(contract.mergeData));
  const pdf = await renderContractPdf({
    title: contract.title,
    text,
    reference: `Contract ${contract.id}`,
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

/** E7-04: signers with single-use tokens, emails through the adapter, status SENT. */
export async function sendContract(
  user: SessionUser,
  id: string,
  input: unknown,
  deps: { email?: Pick<SafeAdapter<"email">, "send"> } = {},
) {
  const db = tenantDb(user.organisationId);
  assertRole(user, CONTRACT_ROLES);
  const { signers } = parseInput(sendContractSchema, input);
  const contract = await db.contract.findUnique({
    where: { id: String(id) },
    include: { account: { select: { name: true } } },
  });
  if (!contract) throw notFound();
  if (contract.status !== "DRAFT") {
    throw new AppError("CONFLICT", "This contract has already been sent.");
  }
  if (!contract.pdfKey) {
    throw new AppError("CONFLICT", "Generate the PDF before sending it for signature.");
  }

  const rows = signers.map((s, i) => ({ ...s, order: i + 1, token: newToken() }));
  const email = deps.email ?? getAdapter("email", { organisationId: user.organisationId });
  for (const s of rows) {
    const link = `${appUrl()}/sign/${s.token}`;
    const res = await email.send({
      to: s.email,
      subject: `Please sign: ${contract.title}`,
      text: `Hello ${s.name},\n\nInfratel has sent you "${contract.title}" for ${contract.account.name} to sign.\n\nOpen this link to read and sign it: ${link}\n\nThe link works once.`,
    });
    if (!res.ok) {
      throw new AppError(
        "INTERNAL",
        `The signing email to ${s.email} couldn't be sent. The contract is still a draft; try again.`,
      );
    }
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

/** E7-05: one signature through a public link. The token works once. */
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
      const state = tokenState(current, contract.status);
      if (state === "used") {
        throw new AppError("CONFLICT", "This link has already been used to sign.");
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
  if (result.status === "SIGNED" && result.before !== "SIGNED") {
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
