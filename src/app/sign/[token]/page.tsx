import type { Metadata } from "next";
import { CheckCircle2, Link2Off } from "lucide-react";

import { CompassMark } from "@/components/shared/compass-mark";
import { formatDateTime } from "@/lib/dates";
import { formatZMW } from "@/lib/money";
import { getSigningView } from "@/modules/contracts/queries";

import { ContractText } from "../../(app)/contracts/contract-parts";
import { SignForm } from "./sign-form";

export const metadata: Metadata = { title: "Sign contract", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Public signing page (E7-05): no session; the single-use token in the link is the key. */
export default async function SignPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const view = await getSigningView(token);

  return (
    <main className="bg-shell text-ink min-h-dvh px-4 py-6 md:px-8 md:py-10">
      <div className="mx-auto flex max-w-[760px] flex-col gap-5">
        <div className="flex items-center gap-2.5 text-lg font-bold">
          <CompassMark className="size-7" />
          <span>Infratel · Contract signing</span>
        </div>

        {!view ? (
          <Notice icon={<Link2Off className="size-6" />} title="This signing link isn't valid">
            Check that you opened the whole link from the email. If it still doesn&apos;t work, ask
            the person who sent the contract for a new one.
          </Notice>
        ) : view.state === "used" ? (
          <Notice
            icon={<CheckCircle2 className="size-6" />}
            title="You've already signed this contract"
          >
            {view.signer.name} signed &ldquo;{view.contract.title}&rdquo;
            {view.signer.signedAt ? ` on ${formatDateTime(view.signer.signedAt)}` : ""}. Each link
            works once, so there is nothing more to do here.
          </Notice>
        ) : view.state === "closed" ? (
          <Notice
            icon={<Link2Off className="size-6" />}
            title="This contract is no longer open for signing"
          >
            Ask the person who sent it whether a new version is on its way.
          </Notice>
        ) : (
          <>
            <section className="bg-card rounded-card flex flex-col gap-4 p-5 md:p-[26px]">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <h1 className="text-[22px] leading-tight font-semibold">
                    {view.contract.title}
                  </h1>
                  <p className="text-mute text-[13px]">
                    For {view.signer.name} ({view.signer.email}) · {view.contract.accountName}
                  </p>
                </div>
                <span className="text-[22px] font-bold tabular-nums">
                  {formatZMW(view.contract.annualValue)}
                </span>
              </div>
              <div className="bg-soft max-h-[45dvh] overflow-y-auto rounded-[20px] p-5">
                <ContractText text={view.contract.text} />
              </div>
            </section>
            <section className="bg-card rounded-card p-5 md:p-[26px]">
              <SignForm token={token} name={view.signer.name} />
            </section>
          </>
        )}
      </div>
    </main>
  );
}

function Notice({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section
      role="status"
      className="bg-card rounded-card flex flex-col items-center gap-3 px-6 py-12 text-center"
    >
      <span className="bg-soft grid size-14 place-items-center rounded-full">{icon}</span>
      <h1 className="text-[22px] font-semibold">{title}</h1>
      <p className="text-mute max-w-[440px] text-sm leading-normal">{children}</p>
    </section>
  );
}
