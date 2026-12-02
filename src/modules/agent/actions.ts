"use server";

// agent module - Brutus as a copilot (E5-09, ADR-006).
//
// askAgentAction: the session user -> the checked message -> one turn of the loop. Reads only.
// confirmAgentWriteAction: the session user -> the signed proposal they tapped Confirm on -> the
// tool's mutation, which checks the role, parses the input and writes the audit row as them.

import { revalidatePath } from "next/cache";

import { getSessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { confirmWrite, runAgentTurn } from "./loop";
import { confirmInputSchema, type AgentInput, type AgentReply, type ConfirmResult } from "./types";

export type AgentResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

export async function askAgentAction(input: AgentInput): Promise<AgentResult<AgentReply>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true, data: await runAgentTurn(user, input) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

export async function confirmAgentWriteAction(input: {
  token: string;
}): Promise<AgentResult<ConfirmResult>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const { token } = confirmInputSchema.parse(input);
    const out = await confirmWrite(user, token);
    if (!out.ok) throw new AppError("CONFLICT", out.message);
    for (const path of out.revalidate) revalidatePath(path);
    return { ok: true, data: out.result };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}
