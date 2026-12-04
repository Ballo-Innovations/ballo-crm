import type { Metadata } from "next";
import { CheckCircle2, Clock, Download, Link2Off } from "lucide-react";

import { CompassMark } from "@/components/shared/compass-mark";
import { formatFor } from "@/lib/format";
import { recordSigningView } from "@/modules/contracts/mutations";
import { getSigningView } from "@/modules/contracts/queries";

import { ContractText } from "../../(app)/contracts/contract-parts";
import { SignForm } from "./sign-form";

export const metadata: Metadata = { title: "Sign contract", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Public signing page (E7-05): no session; the single-use token in the link is the key. */
export default async function SignPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const view = await getSigningView(token);
  // The first open is shown to the sender ("Opened 3 Dec"); a failure here never blocks signing.
  if (view?.state === "ready") await recordSigningView(token).catch(() => null);

  return (
    <main className="bg-shell text-ink min-h-dvh px-4 py-6 md:px-8 md:py-10">
      <div className="mx-auto flex max-w-[760px] flex-col gap-5">
        <div className="flex items-center gap-2.5 text-lg font-bold">
          <CompassMark className="size-7" />
          <span>{view?.orgName ?? "BalloCRM"} · Contract signing</span>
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
            {view.signer.signedAt
              ? ` on ${formatFor(view.contract).dateTime(view.signer.signedAt)}`
              : ""}
            .{" "}
            {view.signedPdf
              ? "Everyone has signed: download your copy below."
              : "Each link works once, so there is nothing more to do here."}
            {view.signedPdf && (
              <a
                href={`/sign/${token}/pdf`}
                className="bg-signal text-signal-fg mx-auto mt-4 flex h-11 w-fit items-center gap-2 rounded-full px-5 text-sm font-semibold"
              >
                <Download className="size-4" aria-hidden /> Signed PDF
              </a>
            )}
          </Notice>
        ) : view.state === "waiting" ? (
          <Notice icon={<Clock className="size-6" />} title="It isn't your turn to sign yet">
            &ldquo;{view.contract.title}&rdquo; is signed in order, and someone before you
            hasn&apos;t signed yet. You&apos;ll get an email as soon as it&apos;s your turn.
          </Notice>
        ) : view.state === "expired" ? (
          <Notice icon={<Link2Off className="size-6" />} title="This signing link has expired">
            Links work for 30 days. Ask {view.orgName} to send you a new one; it replaces this link.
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
                  <h1 className="text-[22px] leading-tight font-semibold">{view.contract.title}</h1>
                  <p className="text-mute text-[13px]">
                    For {view.signer.name} ({view.signer.email}) · {view.contract.accountName}
                  </p>
                </div>
                <span className="text-[22px] font-bold tabular-nums">
                  {formatFor(view.contract).money(view.contract.annualValue)}
                </span>
              </div>
              <div className="bg-soft max-h-[45dvh] overflow-y-auto rounded-[20px] p-5">
                <ContractText text={view.contract.text} />
              </div>
            </section>
            <section className="bg-card rounded-card p-5 md:p-[26px]">
              <SignForm token={token} name={view.signer.name} orgName={view.orgName} />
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
      <div className="text-mute max-w-[440px] text-sm leading-normal">{children}</div>
    </section>
  );
}
