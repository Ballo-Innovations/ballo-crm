"use client";

import { createContext, useContext, useState } from "react";

/**
 * The promo code the sign-up form has applied, shared with the page's heading and the line on
 * the left, which both change once a code gives full access.
 */
type PromoState = { code: string | null; setCode: (code: string | null) => void };

const PromoContext = createContext<PromoState>({ code: null, setCode: () => {} });

export function PromoProvider({
  initial,
  children,
}: {
  initial: string | null;
  children: React.ReactNode;
}) {
  const [code, setCode] = useState(initial);
  return <PromoContext.Provider value={{ code, setCode }}>{children}</PromoContext.Provider>;
}

export const usePromo = () => useContext(PromoContext);

/** "Start your free trial", or "Create your workspace" once a code is applied. */
export function SignupHeading() {
  const { code } = usePromo();
  return <>{code ? "Create your workspace" : "Start your free trial"}</>;
}

/** The line under the headline: the trial, or what the code gives. */
export function SignupLede({ trialDays, planName }: { trialDays: number; planName: string }) {
  const { code } = usePromo();
  return code ? (
    <>
      Your code gives you full access to every feature, with no trial and nothing to pay. Your data
      is kept separate from every other workspace.
    </>
  ) : (
    <>
      {trialDays} days free on the {planName} plan. No card needed. Your data is kept separate from
      every other workspace.
    </>
  );
}
