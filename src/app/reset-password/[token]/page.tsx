import type { Metadata } from "next";
import Link from "next/link";
import { CircleAlert } from "lucide-react";

import { checkResetToken } from "@/modules/password-reset/mutations";
import type { ResetTokenState } from "@/modules/password-reset/service";

import { BackToSignIn } from "../../forgot-password/back-to-sign-in";
import { AuthScreen } from "../../login/auth-screen";
import { ResetForm } from "./reset-form";

// The token is in the address: never send it on to another site as a referrer.
export const metadata: Metadata = { title: "Choose a new password", referrer: "no-referrer" };
export const dynamic = "force-dynamic";

export default async function ResetPasswordPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const state = await checkResetToken(token);
  return (
    <AuthScreen heading="New password" footer={<BackToSignIn />}>
      {state === "valid" ? <ResetForm token={token} /> : <LinkProblem state={state} />}
    </AuthScreen>
  );
}

const PROBLEMS: Record<Exclude<ResetTokenState, "valid">, { title: string; body: string }> = {
  expired: {
    title: "This link has expired",
    body: "Reset links work for 30 minutes. Request a new one and use it straight away.",
  },
  used: {
    title: "This link has already been used",
    body: "Each reset link works once. If you didn't change your password just now, request a new link.",
  },
  invalid: {
    title: "This link isn't valid",
    body: "It may have been copied only in part. Open the link from the email again, or request a new one.",
  },
};

function LinkProblem({ state }: { state: Exclude<ResetTokenState, "valid"> }) {
  const { title, body } = PROBLEMS[state];
  return (
    <div className="flex flex-col gap-5">
      <div
        role="alert"
        className="bg-soft flex gap-3 rounded-2xl px-4 py-4 text-sm leading-relaxed"
      >
        <CircleAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
        <div>
          <p className="font-semibold">{title}</p>
          <p className="text-mute mt-1">{body}</p>
        </div>
      </div>
      <Link
        href="/forgot-password"
        className="bg-ink text-shell flex h-12 items-center justify-center rounded-full text-[15px] font-semibold transition-opacity hover:opacity-90"
      >
        Request a new link
      </Link>
    </div>
  );
}
