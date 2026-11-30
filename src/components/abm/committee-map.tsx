"use client";

import { CommitteeRole, type Stance } from "@prisma/client";

import { cn } from "@/lib/utils";
import { STANCE_LABEL } from "@/modules/accounts/types";
import { groupByRole, mapRoles } from "@/modules/abm/service";
import type { CommitteeMemberView, CommitteeView } from "@/modules/abm/types";
import { COMMITTEE_ROLE_LABEL } from "@/modules/pipeline/types";

/** Stance on the monochrome palette: supporters solid, sceptics dashed, neutral plain. */
const STANCE_STYLE: Record<Stance, string> = {
  SUPPORTER: "bg-ink text-shell border-ink",
  NEUTRAL: "bg-card border-line",
  SKEPTIC: "bg-card border-ink border-dashed",
};

function MemberChip({ m }: { m: CommitteeMemberView }) {
  return (
    <li
      data-testid="committee-chip"
      className={cn("rounded-2xl border px-3 py-2 text-sm", STANCE_STYLE[m.stance])}
    >
      <span className="block truncate font-medium">{m.name}</span>
      <span className="block truncate text-xs opacity-80">
        {[m.title, STANCE_LABEL[m.stance], m.engaged ? "Engaged" : null]
          .filter(Boolean)
          .join(" - ")}
      </span>
    </li>
  );
}

/**
 * The buying committee map (E3-02, TC-31): roles as columns, contacts as chips coloured by
 * stance. A blocker gets its own column so it is never hidden.
 */
export function CommitteeMap({
  committee,
  children,
}: {
  committee: Pick<CommitteeView, "members">;
  /** Extra controls under the map (add / edit forms). */
  children?: React.ReactNode;
}) {
  const groups = groupByRole(committee.members, mapRoles(committee.members));
  return (
    <div className="flex flex-col gap-2" data-testid="committee-map">
      {committee.members.length === 0 && (
        <p className="text-mute text-sm">No one on the buying committee yet.</p>
      )}
      <div className="grid grid-cols-2 gap-2">
        {groups.map((g) => (
          <section
            key={g.role}
            aria-label={`${COMMITTEE_ROLE_LABEL[g.role]} column`}
            className={cn(
              "bg-soft flex min-w-0 flex-col gap-1.5 rounded-[18px] p-2",
              g.role === CommitteeRole.BLOCKER && "border-ink border-2",
            )}
          >
            <h4 className="text-mute px-1 text-xs font-semibold">{COMMITTEE_ROLE_LABEL[g.role]}</h4>
            {g.members.length ? (
              <ul className="flex flex-col gap-1.5">
                {g.members.map((m) => (
                  <MemberChip key={m.id} m={m} />
                ))}
              </ul>
            ) : (
              <p className="text-mute px-1 pb-1 text-xs">Nobody yet</p>
            )}
          </section>
        ))}
      </div>
      {children}
    </div>
  );
}
