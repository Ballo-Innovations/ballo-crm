import type { Metadata } from "next";
import { Clock, Link2Off } from "lucide-react";

import { CompassMark } from "@/components/shared/compass-mark";
import { formatFor } from "@/lib/format";
import { eventForCheckInToken, getOrganisationLocale } from "@/lib/organisation";
import { checkInOpen } from "@/modules/events/service";

import { CheckInForm } from "./check-in-form";

export const metadata: Metadata = { title: "Check in", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Self check-in (E21-13): the page an event's QR code opens. No session; the token is the key. */
export default async function CheckInPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const event = await eventForCheckInToken(token);
  const fmt = event ? formatFor(await getOrganisationLocale(event.organisationId)) : null;
  const open = event ? checkInOpen(event) : false;

  return (
    <main className="bg-shell text-ink min-h-dvh px-4 py-6 md:px-8 md:py-10">
      <div className="mx-auto flex max-w-[480px] flex-col gap-5">
        <div className="flex items-center gap-2.5 text-lg font-bold">
          <CompassMark className="size-7" />
          <span>{event?.organisationName ?? "BalloCRM"}</span>
        </div>
        {!event || !fmt ? (
          <Notice icon={<Link2Off className="size-6" />} title="This check-in link isn't valid">
            Scan the code again, or ask someone at the door to check you in.
          </Notice>
        ) : (
          <section className="bg-card rounded-card flex flex-col gap-4 p-5 md:p-7">
            <div>
              <p className="text-mute text-sm font-semibold">{event.kind}</p>
              <h1 className="text-[26px] leading-tight font-bold tracking-tight">{event.title}</h1>
              <p className="text-mute text-sm">
                {fmt.weekday(event.startsAt)}, {fmt.time(event.startsAt)}
                {event.place ? ` · ${event.place}` : ""}
              </p>
            </div>
            {open ? (
              <CheckInForm token={token} />
            ) : (
              <div className="bg-main flex items-start gap-3 rounded-2xl p-4 text-sm">
                <Clock aria-hidden className="mt-0.5 size-5 shrink-0" />
                <p>
                  Check-in opens two hours before the start and closes two hours after the end. Come
                  back then, or ask someone at the door.
                </p>
              </div>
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
    <section className="bg-card rounded-card flex flex-col items-center gap-3 p-8 text-center">
      <span className="bg-soft grid size-12 place-items-center rounded-full">{icon}</span>
      <h1 className="text-xl font-bold">{title}</h1>
      <p className="text-mute text-sm">{children}</p>
    </section>
  );
}
