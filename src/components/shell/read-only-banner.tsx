import Link from "next/link";
import { ArrowUpRight, Lock } from "lucide-react";

import { CONTINUE_PATH } from "@/lib/organisation-access";

/**
 * Shown on every app page once the free trial has ended and the organisation is read-only
 * (E12-11). Everyone learns why nothing can be changed; an admin also gets the way to continue.
 * There is no payment screen yet (E12-10), so that way is the BalloCRM team's own form.
 */
export function ReadOnlyBanner({
  name,
  endedOn,
  admin,
}: {
  name: string;
  /** The day the trial ended, as shown to people; null when it is not known. */
  endedOn: string | null;
  admin: boolean;
}) {
  return (
    <section
      role="status"
      aria-label="Free trial ended"
      data-testid="read-only-banner"
      className="bg-card mx-3 mt-3 flex flex-col gap-3 rounded-[22px] p-4 md:mx-7 md:flex-row md:items-center md:gap-4 md:px-5"
    >
      <span aria-hidden className="bg-soft grid size-10 shrink-0 place-items-center rounded-full">
        <Lock className="size-[18px]" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold">
          {endedOn ? `The free trial ended on ${endedOn}` : "The free trial has ended"}
        </p>
        <p className="text-mute mt-0.5 text-sm">
          {name} is read-only. Everyone can still sign in, read and export, but nothing can be added
          or changed.{" "}
          {admin
            ? "To keep working, talk to the BalloCRM team."
            : "To keep working, ask an admin to contact the BalloCRM team."}
        </p>
      </div>
      {admin && (
        <Link
          href={CONTINUE_PATH}
          className="bg-ink text-shell inline-flex h-11 shrink-0 items-center justify-center gap-2 self-start rounded-full px-5 text-sm font-semibold whitespace-nowrap transition-opacity hover:opacity-90 md:self-center"
        >
          Talk to the BalloCRM team
          <ArrowUpRight aria-hidden className="size-4" />
        </Link>
      )}
    </section>
  );
}
