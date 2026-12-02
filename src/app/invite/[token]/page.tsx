import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, Clock, Link2Off, UserRoundX } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { CompassMark } from "@/components/shared/compass-mark";
import { getSessionUser } from "@/lib/auth";
import { LOGIN_PATH } from "@/lib/auth-routes";
import { siteConfig } from "@/lib/site";
import { ROLE_LABEL } from "@/modules/cims/types";
import { leaveForInviteAction } from "@/modules/organisations/actions";
import { getInviteView } from "@/modules/organisations/queries";

import { AcceptForm } from "./accept-form";

export const metadata: Metadata = { title: "Join your team", robots: { index: false } };
export const dynamic = "force-dynamic";

const LINK = "text-ink font-semibold underline underline-offset-4";

/**
 * Public accept page for an emailed invitation (E12-13): no session is needed to open it; the
 * single-use token in the link is the key. A new person sets a name and password here; an email
 * that already has an account signs in first and keeps its own name and password.
 */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [view, user] = await Promise.all([getInviteView(token), getSessionUser()]);
  const here = `/invite/${encodeURIComponent(token)}`;
  const loginHref = `${LOGIN_PATH}?callbackUrl=${encodeURIComponent(here)}`;

  return (
    <main className="bg-shell text-ink min-h-dvh px-4 py-6 md:px-8 md:py-10">
      <div className="mx-auto flex max-w-[520px] flex-col gap-5">
        <Link href="/" className="flex items-center gap-2.5 self-start text-lg font-bold">
          <CompassMark className="size-7" label={siteConfig.name} />
          <span aria-hidden>{siteConfig.name}</span>
        </Link>

        {!view ? (
          <Notice icon={<Link2Off className="size-6" />} title="This invitation isn't valid">
            Check that you opened the whole link from the email. If it still doesn&apos;t work, it
            may have been withdrawn or replaced by a newer one: ask the person who invited you to
            send it again.
          </Notice>
        ) : view.state === "used" ? (
          <Notice
            icon={<CheckCircle2 className="size-6" />}
            title="This invitation has already been used"
          >
            Each link works once. If you have joined {view.organisationName},{" "}
            <Link href={LOGIN_PATH} className={LINK}>
              sign in
            </Link>{" "}
            to open it.
          </Notice>
        ) : view.state === "expired" ? (
          <Notice icon={<Clock className="size-6" />} title="This invitation has expired">
            Ask an admin at {view.organisationName} to send it again. The new email will have a
            fresh link.
          </Notice>
        ) : user && user.email !== view.email ? (
          <Notice
            icon={<UserRoundX className="size-6" />}
            title="This invitation is for someone else"
          >
            It was sent to {view.email}, and you are signed in as {user.email}. Sign out to continue
            as {view.email}.
            <form action={leaveForInviteAction} className="mt-5">
              <input type="hidden" name="token" value={token} />
              <AppButton type="submit" variant="secondary">
                Sign out and continue
              </AppButton>
            </form>
          </Notice>
        ) : (
          <section className="bg-card rounded-card flex flex-col gap-5 p-5 md:p-[26px]">
            <div>
              <h1 className="text-[22px] leading-tight font-semibold">
                Join {view.organisationName}
              </h1>
              <p className="text-mute mt-1.5 text-sm leading-normal">
                You have been invited to {view.organisationName} on {siteConfig.name} as{" "}
                <span className="text-ink font-semibold">{ROLE_LABEL[view.role]}</span>, with the
                email <span className="text-ink font-semibold break-all">{view.email}</span>.
              </p>
            </div>
            {view.hasAccount && !user ? (
              <div className="flex flex-col gap-3">
                <p className="text-sm leading-normal">
                  This email already has a {siteConfig.name} account. Sign in to accept; your name
                  and password stay as they are.
                </p>
                <Link
                  href={loginHref}
                  className="bg-ink text-shell inline-flex h-[52px] items-center justify-center rounded-full px-[26px] text-[15px] font-semibold transition-opacity hover:opacity-90"
                >
                  Sign in to accept
                </Link>
              </div>
            ) : (
              <>
                {view.hasAccount ? (
                  <p className="text-sm leading-normal">
                    You are signed in as {view.email}. Your name and password stay as they are.
                  </p>
                ) : (
                  <p className="text-sm leading-normal">
                    Set your name and a password to create your account.
                  </p>
                )}
                <AcceptForm
                  token={token}
                  email={view.email}
                  organisationName={view.organisationName}
                  newPerson={!view.hasAccount}
                />
              </>
            )}
          </section>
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
