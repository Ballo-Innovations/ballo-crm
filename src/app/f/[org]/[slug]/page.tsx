import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { formatTime, formatWeekday, toISODate } from "@/lib/dates";
import { getPublicPage } from "@/modules/publicpages/queries";

import { PublicForm, type DaySlots } from "./public-form";

type Params = Promise<{ org: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { org, slug } = await params;
  const view = await getPublicPage(org, slug).catch(() => null);
  return { title: view ? `${view.page.title} · ${view.organisation}` : "Not found" };
}

/**
 * A public form or booking page (E21-12) at /f/<organisation>/<slug>. No sign-in: the
 * organisation comes from the address. A form's answers become a lead; a booking page also
 * offers the open times of its owners for the next two weeks.
 */
export default async function PublicPageRoute({ params }: { params: Params }) {
  const { org, slug } = await params;
  const view = await getPublicPage(org, slug);
  if (!view) notFound();
  const { page, timeZone } = view;

  const days: DaySlots[] = [];
  for (const s of view.slots) {
    const key = toISODate(s.startsAt, { timeZone });
    let day = days.find((d) => d.key === key);
    if (!day) {
      day = {
        key,
        label: formatWeekday(s.startsAt, { timeZone }),
        times: [],
      };
      days.push(day);
    }
    day.times.push({ iso: s.startsAt.toISOString(), label: formatTime(s.startsAt, { timeZone }) });
  }

  return (
    <main className="bg-shell text-ink flex min-h-dvh items-start justify-center px-4 py-10 md:items-center">
      <div className="bg-card rounded-card w-full max-w-[600px] p-6 md:p-10">
        <p className="text-mute text-xs font-semibold tracking-wide uppercase">
          {view.organisation}
        </p>
        <h1 className="mt-2 text-[28px] leading-tight font-semibold">{page.title}</h1>
        {page.intro && (
          <p className="text-mute mt-2 text-[15px] whitespace-pre-line">{page.intro}</p>
        )}
        {page.kind === "BOOKING" && (
          <p className="text-mute mt-2 text-sm">
            {page.minutes} minutes · times in {timeZone.replace(/_/g, " ")}
          </p>
        )}
        {view.closed ? (
          <p role="status" className="bg-soft mt-6 rounded-[22px] p-5 text-[15px]">
            This page is not taking answers at the moment. Please contact {view.organisation}{" "}
            directly.
          </p>
        ) : (
          <PublicForm
            org={view.orgSlug}
            slug={page.slug}
            fields={page.fields}
            consentText={page.consentText}
            booking={page.kind === "BOOKING"}
            days={days}
          />
        )}
      </div>
    </main>
  );
}
