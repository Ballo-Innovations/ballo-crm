import type { Metadata } from "next";

import { AuthScreen } from "../login/auth-screen";
import { BackToSignIn } from "./back-to-sign-in";
import { ForgotForm } from "./forgot-form";

export const metadata: Metadata = { title: "Reset your password" };

export default function ForgotPasswordPage() {
  return (
    <AuthScreen heading="Reset password" footer={<BackToSignIn />}>
      <ForgotForm />
    </AuthScreen>
  );
}
