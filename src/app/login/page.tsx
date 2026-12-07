import type { Metadata } from "next";

import { safeCallbackUrl } from "@/lib/auth-routes";

import { AuthScreen } from "./auth-screen";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string; reset?: string }>;
}) {
  const { callbackUrl, reset } = await searchParams;
  return (
    <AuthScreen heading="Sign in" title="To your workspace">
      <LoginForm callbackUrl={safeCallbackUrl(callbackUrl)} passwordChanged={reset === "done"} />
    </AuthScreen>
  );
}
