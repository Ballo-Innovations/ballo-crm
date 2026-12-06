import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { SectionHeader } from "@/components/shell/section-header";
import { getSessionUser } from "@/lib/auth";
import { formatterFor } from "@/lib/organisation";
import { can } from "@/lib/rbac";
import { appUrl } from "@/modules/contracts/links";
import { getEvent, listEvents } from "@/modules/events/queries";

import { EventsList } from "./events-list";

export const metadata: Metadata = { title: "Events" };

/**
 * Events (E21-13): upcoming and past events with their attendance. `?open=new` adds one,
 * `?open=<id>` opens its check-in: the QR code, tap-in by name and who came.
 */
export default async function EventsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fevents");
  if (!can(user, "records.view")) forbidden();
  const raw = await searchParams;
  const when = raw.when === "past" ? "past" : "upcoming";
  const openId = typeof raw.open === "string" && raw.open ? raw.open : null;
  const [events, open, fmt] = await Promise.all([
    listEvents(user, when),
    openId && openId !== "new" ? getEvent(user, openId) : null,
    formatterFor(user.organisationId),
  ]);
  // The datetime field shows wall-clock time in the organisation's zone.
  const wall = (d: Date | null) => (d ? `${fmt.isoDate(d)}T${fmt.time(d)}` : "");

  return (
    <>
      <SectionHeader />
      <EventsList
        when={when}
        events={events}
        openId={openId}
        open={
          open
            ? {
                ...open,
                checkInLink: `${appUrl()}/checkin/${open.checkInToken}`,
                startsAtWall: wall(open.startsAt),
                endsAtWall: wall(open.endsAt),
              }
            : openId && openId !== "new"
              ? "missing"
              : null
        }
        canManage={can(user, "engagement.log")}
      />
    </>
  );
}
