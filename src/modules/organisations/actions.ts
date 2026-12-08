"use server";

// organisations module - sign-up, memberships, switching and onboarding (ADR-005).
//
// Server actions. Sign-up is public: it is rate-limited per caller instead of role-checked.

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AuthError } from "next-auth";

import { signIn, signOut, updateSession } from "@/auth";
import { getSessionUser, type SessionUser } from "@/lib/auth";
import { HOME_PATH } from "@/lib/auth-routes";
import { AppError } from "@/lib/errors";
import { errorResponse, type ErrorBody } from "@/lib/validation";
import { clientKey, createRateLimiter } from "@/modules/integrations/email-inbound/service";

import {
  acceptInvite,
  createOrganisation,
  inviteMember,
  resendInvite,
  revokeInvite,
  signUp,
  updateOrganisationLocale,
} from "./mutations";
import { checkPromoCode } from "@/modules/platform/queries";
import { PROMO_EMPTY_MESSAGE, PROMO_INVALID_MESSAGE } from "@/modules/platform/service";

import { listMyOrganisations, memberIn } from "./queries";
import { chatTurn, finishChat, getChat } from "@/modules/onboarding/chat-mutations";
import type { ChatState } from "@/modules/onboarding/chat-service";
import type { AcceptedInvite } from "./types";

export type SignUpState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  values?: { name: string; email: string; company: string; promoCode: string };
};

/**
 * 20 sign-up attempts an hour per caller; per process, in memory (as the webhooks and the public
 * form). Generous on purpose: a whole office shares one address, and a mistyped form counts.
 */
const signupLimiter = createRateLimiter({ limit: 20, windowMs: 60 * 60_000 });

const ONBOARDING_PATH = "/onboarding";

/** Creates the person and their organisation, signs them in and sends them to onboarding. */
export async function signUpAction(_prev: SignUpState, form: FormData): Promise<SignUpState> {
  const field = (name: string) => String(form.get(name) ?? "");
  const values = {
    name: field("name"),
    email: field("email"),
    company: field("company"),
    promoCode: field("promoCode"),
  };
  const password = field("password");
  const confirmPassword = field("confirmPassword");

  if (!signupLimiter.hit(clientKey(await headers())).ok) {
    return { values, error: "Too many sign-ups from here. Try again in a little while." };
  }
  try {
    await signUp({ ...values, password, confirmPassword, plan: field("plan") || undefined });
  } catch (err) {
    const { body } = errorResponse(err);
    return { values, error: body.error.message, fieldErrors: body.error.fields };
  }

  try {
    await signIn("credentials", {
      email: values.email,
      password,
      redirectTo: ONBOARDING_PATH,
    });
    return {};
  } catch (error) {
    // A successful sign-in throws Next's redirect, which must propagate.
    if (error instanceof AuthError) {
      return { values, error: "Your account is ready. Sign in to continue." };
    }
    throw error;
  }
}

export type PromoCheck = { ok: true; code: string } | { ok: false; error: string };

/** 30 code checks an hour per caller, so the Apply button cannot be used to guess codes. */
const promoLimiter = createRateLimiter({ limit: 30, windowMs: 60 * 60_000 });

/**
 * The sign-up form's Apply button: is this promo code usable right now? Public and rate-limited;
 * it answers yes with the code as stored, or one message for every no. Nothing is redeemed here:
 * signing up checks again and redeems in the same transaction.
 */
export async function checkPromoCodeAction(raw: string): Promise<PromoCheck> {
  const typed = String(raw ?? "").trim();
  if (!typed) return { ok: false, error: PROMO_EMPTY_MESSAGE };
  if (!promoLimiter.hit(clientKey(await headers())).ok) {
    return { ok: false, error: "Too many tries from here. Try again in a little while." };
  }
  const result = await checkPromoCode(typed);
  return result.ok ? result : { ok: false, error: PROMO_INVALID_MESSAGE };
}

/**
 * Moves the session to another organisation the person belongs to. The membership is checked
 * again where the session is rewritten (src/auth.ts), so this cannot open one they are not in.
 */
export async function switchOrganisationAction(organisationId: string): Promise<void> {
  const user = await getSessionUser();
  if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
  const mine = await listMyOrganisations(user);
  if (!mine.some((o) => o.id === organisationId)) {
    throw new AppError("NOT_FOUND", "That organisation isn't available.");
  }
  await updateSession({ organisationId } as Parameters<typeof updateSession>[0]);
  redirect(HOME_PATH);
}

export type NewOrganisationState = { error?: string; fieldErrors?: Record<string, string> };

/** A signed-in person sets up another organisation, moves into it and starts its onboarding. */
export async function createOrganisationAction(
  _prev: NewOrganisationState,
  form: FormData,
): Promise<NewOrganisationState> {
  let organisationId: string;
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    organisationId = (
      await createOrganisation(user, { company: String(form.get("company") ?? "") })
    ).id;
  } catch (err) {
    const { body } = errorResponse(err);
    return { error: body.error.message, fieldErrors: body.error.fields };
  }
  await updateSession({ organisationId } as Parameters<typeof updateSession>[0]);
  redirect(ONBOARDING_PATH);
}

// ---------- Invitations (E12-13) ----------

type InviteActionResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

/** The admin's side: the session user into the checked, validated, audited write. */
async function asMember<T>(
  work: (user: SessionUser) => Promise<T>,
): Promise<InviteActionResult<T>> {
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

/** Settings > Organisation (E12-16): the currency and time zone. Every page shows them. */
export async function updateOrganisationLocaleAction(input: Record<string, string | boolean>) {
  const result = await asMember((user) => updateOrganisationLocale(user, input));
  if (result.ok) revalidatePath("/", "layout");
  return result;
}

export async function inviteMemberAction(input: Record<string, string>) {
  return asMember(async (user) => (await inviteMember(user, input)).email);
}

export async function resendInviteAction(id: string) {
  return asMember(async (user) => (await resendInvite(user, id)).email);
}

export async function revokeInviteAction(id: string) {
  return asMember((user) => revokeInvite(user, id));
}

/**
 * Signs out and comes back to the same invitation: for someone who opened a link meant for
 * another email while signed in as themselves.
 */
export async function leaveForInviteAction(form: FormData): Promise<void> {
  const token = encodeURIComponent(String(form.get("token") ?? ""));
  await signOut({ redirectTo: `/invite/${token}` });
}

export type AcceptInviteState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  values?: { name: string };
};

/**
 * 20 attempts an hour per caller, as sign-up: the accept page is public, and a guessed token
 * must not be cheap to try.
 */
const acceptLimiter = createRateLimiter({ limit: 20, windowMs: 60 * 60_000 });

/**
 * Accepts the invitation in the link. A new person is signed in with the password they just
 * set; someone already signed in is moved into the organisation they joined.
 */
export async function acceptInviteAction(
  _prev: AcceptInviteState,
  form: FormData,
): Promise<AcceptInviteState> {
  const field = (name: string) => String(form.get(name) ?? "");
  const values = { name: field("name") };
  const password = field("password");

  if (!acceptLimiter.hit(clientKey(await headers())).ok) {
    return { values, error: "Too many attempts from here. Try again in a little while." };
  }
  let accepted: AcceptedInvite;
  try {
    const user = await getSessionUser();
    accepted = await acceptInvite(field("token"), { name: values.name, password }, user);
  } catch (err) {
    const { body } = errorResponse(err);
    return { values, error: body.error.message, fieldErrors: body.error.fields };
  }

  if (!accepted.created) {
    await updateSession({
      organisationId: accepted.organisationId,
    } as Parameters<typeof updateSession>[0]);
    redirect(HOME_PATH);
  }
  try {
    await signIn("credentials", { email: accepted.email, password, redirectTo: HOME_PATH });
    return {};
  } catch (error) {
    // A successful sign-in throws Next's redirect, which must propagate.
    if (error instanceof AuthError) {
      return { error: "You're in. Sign in with your new password to continue." };
    }
    throw error;
  }
}

// ---------- New workspace from the sidebar (the dialog that grows into the setup chat) ----------

export type WorkspaceResult<T> = { ok: true; data: T } | ({ ok: false } & ErrorBody);

async function signedIn<T>(work: (user: SessionUser) => Promise<T>): Promise<WorkspaceResult<T>> {
  try {
    const user = await getSessionUser();
    if (!user) throw new AppError("UNAUTHENTICATED", "Sign in to continue.");
    return { ok: true, data: await work(user) };
  } catch (err) {
    return { ok: false, ...errorResponse(err).body };
  }
}

/**
 * Creates the workspace and returns its setup chat. The session stays where it is, so the app
 * behind the dialog does not move until setup is finished.
 */
export async function createWorkspaceAction(input: {
  company: string;
}): Promise<WorkspaceResult<{ id: string; name: string; chat: ChatState }>> {
  return signedIn(async (user) => {
    const created = await createOrganisation(user, { company: input.company });
    const chat = await getChat(await memberIn(user, created.id));
    return { id: created.id, name: created.name, chat };
  });
}

/** One turn of the new workspace's setup chat, in that workspace. */
export async function workspaceChatTurnAction(
  organisationId: string,
  input: { text: string },
): Promise<WorkspaceResult<ChatState>> {
  return signedIn(async (user) => chatTurn(await memberIn(user, organisationId), input));
}

/** Saves the new workspace's setup, then moves the session into it and opens its dashboard. */
export async function finishWorkspaceAction(
  organisationId: string,
): Promise<WorkspaceResult<null> | undefined> {
  const result = await signedIn(async (user) => {
    await finishChat(await memberIn(user, organisationId));
    return null;
  });
  if (!result.ok) return result;
  await updateSession({ organisationId } as Parameters<typeof updateSession>[0]);
  revalidatePath("/", "layout");
  redirect(HOME_PATH);
}
