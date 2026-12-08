import type { Metadata } from "next";
import { Link2Off } from "lucide-react";

import { CompassMark } from "@/components/shared/compass-mark";
import { publicIntakeLink } from "@/modules/leadgen/links/handler";

import { ReferralForm } from "./referral-form";

export const metadata: Metadata = { title: "Refer a company", robots: { index: false } };
export const dynamic = "force-dynamic";

/**
 * A partner's referral link (E13-19). No session: the token is the key and names the one
 * organisation the referral goes to. A link that is off, expired or unknown shows a plain message
 * and no form; the partner never sees any CRM data, only a thank you after sending.
 */
export default async function IntakeLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const link = await publicIntakeLink(token);
  const name = link.state === "UNKNOWN" ? "BalloCRM" : link.organisationName;

  return (
    <main className="bg-shell text-ink min-h-dvh px-4 py-6 md:px-8 md:py-10">
      <div className="mx-auto flex max-w-[560px] flex-col gap-5">
        <div className="flex items-center gap-2.5 text-lg font-bold">
          <CompassMark className="size-7" />
          <span>{name}</span>
        </div>
        {link.state === "UNKNOWN" || link.kind !== "PARTNER" ? (
          <Notice title="This link isn't valid">
            Check the address with the person who sent it to you.
          </Notice>
        ) : link.state === "OFF" || link.state === "EXPIRED" ? (
          <Notice title="This link is no longer taking referrals">
            Contact {link.organisationName} directly if you would like to refer someone.
          </Notice>
        ) : link.state === "READ_ONLY" ? (
          <Notice title="This form is not taking referrals at the moment">
            Please contact {link.organisationName} directly. Nothing has been sent from this page.
          </Notice>
        ) : (
          <section className="bg-card rounded-card p-6 md:p-10">
            <p className="text-mute text-xs font-semibold tracking-wide uppercase">
              Referral from {link.label}
            </p>
            <h1 className="mt-2 text-[28px] leading-tight font-semibold">Refer a company</h1>
            <p className="text-mute mt-2 text-[15px]">
              Tell {link.organisationName} who to contact. They will reach out to them directly.
            </p>
            <ReferralForm token={token} />
          </section>
        )}
      </div>
    </main>
  );
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="bg-card rounded-card flex flex-col items-center gap-3 p-8 text-center">
      <span className="bg-soft grid size-12 place-items-center rounded-full">
        <Link2Off aria-hidden className="size-6" />
      </span>
      <h1 className="text-xl font-bold">{title}</h1>
      <p className="text-mute text-sm">{children}</p>
    </section>
  );
}
