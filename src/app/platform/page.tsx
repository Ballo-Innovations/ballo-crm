import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, LogOut } from "lucide-react";

import { signOutAction } from "@/app/login/actions";
import { CompassMark } from "@/components/shared/compass-mark";
import { GhostRows } from "@/components/shared/page-states";
import { getSessionIdentity } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { PLANS } from "@/lib/plans";
import { siteConfig } from "@/lib/site";
import {
  isPlatformAdmin,
  listOrganisations,
  listPromoCodes,
  platformOrganisationSlug,
} from "@/modules/platform/queries";
import {
  consoleStatus,
  looksLikeTest,
  summarise,
  trialDaysLeft,
  trialEndsWithinWeek,
  trialLeftLabel,
} from "@/modules/platform/service";

import { OrganisationsTable, type ConsoleRow } from "./organisations-table";
import { PromoCodes, type PromoRow } from "./promo-codes";

export const metadata: Metadata = { title: "Platform console" };
export const dynamic = "force-dynamic";

/**
 * The platform admin console (E12-14): every organisation on the platform, for Ballo staff. It
 * sits outside the app shell because it is outside any organisation. Guarded on the server by
 * `User.platformAdmin`, read from the database; for everyone else, signed in or not, this page
 * is a 404 (someone signed out is sent to sign in first by the middleware, like any page).
 */
export default async function PlatformPage() {
  const me = await getSessionIdentity();
  if (!me || !(await isPlatformAdmin(me.id))) notFound();

  let rows: ConsoleRow[] | "error";
  let summary = null;
  try {
    const now = new Date();
    const ownSlug = platformOrganisationSlug();
    const organisations = await listOrganisations(me, now);
    summary = summarise(
      organisations.map((o) => ({ status: o.status, readOnly: o.access === "READ_ONLY" })),
    );
    // Dates are written out here, in Lusaka time, so the server and the browser agree.
    rows = organisations.map((o) => {
      // Page review: the filters, the trial week and the test rule are worked out here too.
      const endsThisWeek = trialEndsWithinWeek(o, now);
      return {
        id: o.id,
        name: o.name,
        slug: o.slug,
        plan: o.plan,
        planName: PLANS[o.plan].name,
        status: o.status,
        statusKey: consoleStatus(o),
        access: o.access,
        trialEnds: o.trialEndsAt ? formatDate(o.trialEndsAt, { year: true }) : null,
        trialEndsAtMs: o.trialEndsAt?.getTime() ?? null,
        trialEndsThisWeek: endsThisWeek,
        trialLeft:
          endsThisWeek && o.trialEndsAt ? trialLeftLabel(trialDaysLeft(o.trialEndsAt, now)) : null,
        paidUntil: o.paidUntil ? formatDate(o.paidUntil, { year: true }) : null,
        activeMembers: o.activeMembers,
        seats: PLANS[o.plan].seats,
        created: formatDate(o.createdAt, { year: true }),
        actions: o.actions,
        test: looksLikeTest(o, ownSlug),
      };
    });
  } catch {
    rows = "error";
  }

  let promoRows: PromoRow[] | "error";
  try {
    promoRows = (await listPromoCodes(me)).map((c) => ({
      id: c.id,
      code: c.code,
      note: c.note,
      planName: PLANS[c.plan].name,
      uses:
        c.maxRedemptions === null ? `${c.redemptions}` : `${c.redemptions} of ${c.maxRedemptions}`,
      expires: c.expiresAt ? formatDate(c.expiresAt, { year: true }) : null,
      active: c.active,
      usable: c.usable,
    }));
  } catch {
    promoRows = "error";
  }

  return (
    <div className="bg-shell text-ink min-h-dvh px-3 py-4 md:px-8 md:py-6">
      <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-5">
        <header className="flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-2.5 text-xl font-bold">
            <CompassMark label={siteConfig.name} />
            <span aria-hidden>{siteConfig.name}</span>
          </span>
          <span className="bg-ink text-shell rounded-full px-3 py-1 text-xs font-semibold">
            Platform
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Link
              href="/dashboard"
              className="bg-card hover:bg-soft inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors"
            >
              <ArrowLeft aria-hidden className="size-4" />
              Back to the app
            </Link>
            <form action={signOutAction}>
              <button
                type="submit"
                aria-label="Sign out"
                title="Sign out"
                className="bg-card hover:bg-soft grid size-11 place-items-center rounded-full transition-colors"
              >
                <LogOut className="size-4" />
              </button>
            </form>
          </div>
        </header>

        <main id="main" className="bg-main flex flex-col gap-5 rounded-3xl p-3 md:p-7">
          <div>
            <h1 className="text-[26px] font-bold tracking-tight">Organisations</h1>
            <p className="text-mute mt-1 text-[15px]" data-testid="platform-summary">
              {summary
                ? `${summary.total} on the platform: ${summary.trialing} trialing, ${summary.active} active, ${summary.suspended} suspended; ${summary.readOnly} read-only (trial ended or payment overdue).`
                : "Every organisation on the platform."}
            </p>
            <p className="text-mute mt-1 text-sm">Signed in as {me.name || me.email}.</p>
          </div>
          <Suspense
            fallback={
              <section
                aria-busy="true"
                aria-label="Loading organisations"
                className="bg-card rounded-card p-4 md:p-[26px]"
              >
                <GhostRows count={5} />
              </section>
            }
          >
            <OrganisationsTable rows={rows} />
          </Suspense>
          <PromoCodes rows={promoRows} />
        </main>
      </div>
    </div>
  );
}
