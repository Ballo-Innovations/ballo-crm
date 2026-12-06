// assist module - Fill with Brutus (E5-12). Reads form values out of pasted text: Brutus's
// crm-extract keeps only values quoted from the text, and the rules in service.ts read amounts,
// dates, emails, phones, accounts and products when Brutus is off, out of allowance or fails.
// Nothing is saved: the values go back to the form, which the user checks and saves.

import "server-only";

import { createHash } from "node:crypto";

import { z } from "zod";

import { assertCan, type RbacUser } from "@/lib/rbac";
import type { ExtractionDeps } from "@/lib/extraction-client";
import { extractStructured } from "@/lib/llm";
import { tenantDb } from "@/lib/tenant-db";
import { listAccountOptions } from "@/modules/pipeline/queries";
import { getSectors } from "@/modules/sectors/queries";

import { fillMore } from "./fill-more";
import { matchOption, mergeFill, parseCloseDate, parseKwacha, rulesFill } from "./service";
import { fillInputSchema, type FillInput, type FillResult } from "./types";

const text = (description: string) => z.string().describe(description).optional();

function dealSchema(codes: string[]) {
  return z.object({
    accountName: text("The customer company's name as written"),
    name: text("A short deal name, as written, if the text gives one"),
    amount: text("The deal's annual value exactly as written, for example K250k"),
    closeDate: text("When it is expected to close, exactly as written"),
    products:
      codes.length > 0
        ? z
            .array(z.enum(codes as [string, ...string[]]))
            .describe("Product codes the text asks for")
            .optional()
        : z.array(z.string()).describe("Products the text names").optional(),
  });
}

function leadSchema(sectors: string[]) {
  return z.object({
    company: text("The company"),
    contactName: text("The contact person's full name"),
    email: text("The contact's email"),
    phone: text("The contact's phone number"),
    source: text("Where the lead came from, for example a referral or an event"),
    sector:
      sectors.length > 0
        ? z
            .enum(sectors as [string, ...string[]])
            .describe("The company's sector")
            .optional()
        : text("The company's sector"),
    notes: text("Anything else worth keeping, in a sentence"),
  });
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Form values from pasted text. Never throws for Brutus trouble; the rules answer instead. */
export async function fillForm(
  user: RbacUser,
  raw: FillInput,
  deps: Partial<ExtractionDeps> = {},
  now: Date = new Date(),
): Promise<FillResult> {
  const input = fillInputSchema.parse(raw);
  // The same permission as saving the form it fills.
  assertCan(
    user,
    input.form === "invite"
      ? "admin.manage"
      : input.form === "engagement"
        ? "engagement.log"
        : "records.edit",
  );
  if (input.form !== "deal" && input.form !== "lead") {
    return fillMore(user, input.form, input.text, input.context, deps);
  }
  const db = tenantDb(user.organisationId);
  const refId = `assist:${input.form}:${createHash("sha256").update(input.text).digest("hex").slice(0, 16)}`;

  if (input.form === "deal") {
    const [accounts, catalogue] = await Promise.all([
      listAccountOptions(user),
      db.product.findMany({ orderBy: { code: "asc" }, select: { code: true, name: true } }),
    ]);
    const rules = rulesFill("deal", input.text, { now, accounts, catalogue });
    const schema = dealSchema(catalogue.map((p) => p.code));
    const out = await extractStructured(
      user.organisationId,
      { kind: "assist-deal", schema, source: input.text, refId },
      deps,
    );
    const v = out?.values ?? {};
    const ai: Record<string, string> = {};
    const accountId = str(v.accountName) ? matchOption(str(v.accountName), accounts) : null;
    if (accountId) ai.accountId = accountId;
    if (str(v.name)) ai.name = str(v.name).slice(0, 120);
    const amount = str(v.amount) ? parseKwacha(str(v.amount)) : null;
    if (amount !== null) ai.amount = String(amount);
    const close = str(v.closeDate) ? parseCloseDate(str(v.closeDate), now) : null;
    if (close) ai.closeDate = close;
    const codes = (v.products ?? []).filter((c) => catalogue.some((p) => p.code === c));
    if (codes.length) ai.productCodes = codes.join(", ");
    return {
      values: mergeFill(rules, ai),
      source: Object.keys(ai).length ? "brutus" : "rules",
    };
  }

  const sectors = (await getSectors(user)).filter((s) => !s.archived).map((s) => s.key);
  const rules = rulesFill("lead", input.text, { now, accounts: [], catalogue: [] });
  const out = await extractStructured(
    user.organisationId,
    { kind: "assist-lead", schema: leadSchema(sectors), source: input.text, refId },
    deps,
  );
  const ai: Record<string, string> = {};
  for (const [k, value] of Object.entries(out?.values ?? {})) {
    if (str(value)) ai[k] = str(value).slice(0, k === "notes" ? 1000 : 200);
  }
  return {
    values: mergeFill(rules, ai),
    source: Object.keys(ai).length ? "brutus" : "rules",
  };
}
