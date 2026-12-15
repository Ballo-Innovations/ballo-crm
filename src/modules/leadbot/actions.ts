"use server";

// leadbot module - server actions (E13-16, E16-04).

import { revalidatePath } from "next/cache";

import { getSessionUser, type SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";

import { saveBotSettings, setAgentKillSwitch } from "./mutations";
import type { BotSettings } from "./service";
import type { BotSettingsInput } from "./types";

export type ActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function run<T>(work: (user: SessionUser) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    const data = await work(user);
    revalidatePath("/settings");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/** Sets what a source's bot does and its first reply. */
export async function saveBotSettingsAction(
  input: BotSettingsInput,
): Promise<ActionResult<BotSettings>> {
  return run((user) => saveBotSettings(user, input));
}

/** Turns every agent reply off at once, or back on. */
export async function setAgentKillSwitchAction(off: boolean): Promise<ActionResult<boolean>> {
  return run((user) => setAgentKillSwitch(user, { off }));
}
