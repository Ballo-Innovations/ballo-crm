"use client";

import { useVocabulary } from "@/components/industry/industry-provider";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CommitteeRole, type Stance } from "@prisma/client";

import { MemberBrief } from "@/components/abm/member-brief";
import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { cn } from "@/lib/utils";
import {
  addCommitteeMemberAction,
  removeCommitteeMemberAction,
  updateCommitteeMemberAction,
} from "@/modules/abm/actions";
import { groupByRole, mapRoles } from "@/modules/abm/service";
import type { CommitteeMemberView, CommitteeView } from "@/modules/abm/types";
import { STANCE_LABEL } from "@/modules/accounts/types";
import { missingCommitteeRoles } from "@/modules/pipeline/service";

/** Stance on the monochrome palette: supporters solid, sceptics dashed, neutral plain. */
const STANCE_STYLE: Record<Stance, string> = {
  SUPPORTER: "bg-ink text-shell border-ink",
  NEUTRAL: "bg-card border-line",
  SKEPTIC: "bg-card border-ink border-dashed",
};

const ROLES = Object.values(CommitteeRole);

function MemberChip({
  m,
  onEdit,
  onBrief,
}: {
  m: CommitteeMemberView;
  onEdit?: () => void;
  onBrief?: () => void;
}) {
  return (
    <li
      data-testid="committee-chip"
      className={cn(
        "flex items-start justify-between gap-1 rounded-2xl border px-3 py-2 text-sm",
        STANCE_STYLE[m.stance],
      )}
    >
      <span className="min-w-0">
        <span className="block truncate font-medium">{m.name}</span>
        <span className="block truncate text-xs opacity-80">
          {[m.title, STANCE_LABEL[m.stance], m.engaged ? "Engaged" : null]
            .filter(Boolean)
            .join(" - ")}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        {onBrief && (
          <button
            type="button"
            onClick={onBrief}
            aria-label={`Brief for ${m.name}`}
            className="text-xs font-semibold underline underline-offset-2"
          >
            Brief
          </button>
        )}
        {onEdit && (
          <button
            type="button"
            onClick={onEdit}
            aria-label={`Edit ${m.name}`}
            className="text-xs font-semibold underline underline-offset-2"
          >
            Edit
          </button>
        )}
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
  onEdit,
  onBrief,
  children,
}: {
  committee: Pick<CommitteeView, "members">;
  /** When set, each chip offers Edit. */
  onEdit?: (m: CommitteeMemberView) => void;
  /** When set, each chip offers its role brief. */
  onBrief?: (m: CommitteeMemberView) => void;
  /** Extra controls under the map (add / edit forms). */
  children?: React.ReactNode;
}) {
  const COMMITTEE_ROLE_LABEL = useVocabulary().labels.committeeRole;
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
                  <MemberChip
                    key={m.id}
                    m={m}
                    onEdit={onEdit && (() => onEdit(m))}
                    onBrief={onBrief && (() => onBrief(m))}
                  />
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

const selectClass =
  "bg-card focus:border-ink h-[46px] rounded-full border-[1.5px] border-transparent px-4 text-sm outline-none";

function RoleSelect({ defaultValue, error }: { defaultValue?: CommitteeRole; error?: string }) {
  const COMMITTEE_ROLE_LABEL = useVocabulary().labels.committeeRole;
  return (
    <label className="flex flex-col gap-1.5 pt-2">
      <span className={cn("text-[13px] font-semibold", error && "text-danger")}>Role</span>
      <select name="role" defaultValue={defaultValue ?? ""} className={selectClass}>
        <option value="">Pick a role</option>
        {ROLES.map((r) => (
          <option key={r} value={r}>
            {COMMITTEE_ROLE_LABEL[r]}
          </option>
        ))}
      </select>
      {error && <span className="text-danger pl-1 text-xs">{error}</span>}
    </label>
  );
}

/**
 * The committee map with its controls (E3-02): coverage (scoring spec `c_bc`), the scoring roles
 * still missing, and, for users who may edit the deal, add / change role or engaged / remove.
 */
export function CommitteeEditor({ committee }: { committee: CommitteeView }) {
  const COMMITTEE_ROLE_LABEL = useVocabulary().labels.committeeRole;
  const router = useRouter();
  const [mode, setMode] = useState<
    { kind: "add" } | { kind: "edit"; id: string } | { kind: "brief"; id: string } | null
  >(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, startSaving] = useTransition();
  const missing = missingCommitteeRoles(committee.members);
  const editing =
    mode?.kind === "edit" ? committee.members.find((m) => m.id === mode.id) : undefined;
  const free = committee.contacts.filter(
    (c) => !committee.members.some((m) => m.contactId === c.id),
  );

  function close() {
    setMode(null);
    setErrors({});
  }

  function save(
    work: () => Promise<
      { ok: true } | { ok: false; error: { message: string; fields?: Record<string, string> } }
    >,
    done: string,
  ) {
    startSaving(async () => {
      const res = await work();
      if (res.ok) {
        notify.success(done);
        close();
        router.refresh();
        return;
      }
      setErrors(res.error.fields ?? {});
      notify.error(res.error.message);
    });
  }

  function submitAdd(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const input = {
      contactId: String(fd.get("contactId") ?? ""),
      role: String(fd.get("role") ?? ""),
      engaged: fd.get("engaged") ? "true" : "false",
    };
    save(() => addCommitteeMemberAction(committee.opportunityId, input), "Added to the committee");
  }

  function submitEdit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editing) return;
    const fd = new FormData(e.currentTarget);
    const input = {
      role: String(fd.get("role") ?? ""),
      engaged: fd.get("engaged") ? "true" : "false",
    };
    save(() => updateCommitteeMemberAction(editing.id, input), "Committee member saved");
  }

  return (
    <CommitteeMap
      committee={committee}
      onEdit={committee.canEdit ? (m) => setMode({ kind: "edit", id: m.id }) : undefined}
      onBrief={(m) => setMode({ kind: "brief", id: m.id })}
    >
      <p className="text-mute text-xs" data-testid="committee-coverage">
        Coverage {Math.round(committee.coverage * 100)}%
      </p>
      {missing.length > 0 && (
        <p className="text-mute text-xs">
          Missing: {missing.map((r) => COMMITTEE_ROLE_LABEL[r]).join(", ")}
        </p>
      )}

      {committee.canEdit && !mode && (
        <div>
          <AppButton variant="tertiary" size="sm" onClick={() => setMode({ kind: "add" })}>
            Add committee member
          </AppButton>
        </div>
      )}

      {mode?.kind === "brief" && committee.members.some((m) => m.id === mode.id) && (
        <MemberBrief key={mode.id} memberId={mode.id} onClose={close} />
      )}

      {mode?.kind === "add" && (
        <form
          onSubmit={submitAdd}
          noValidate
          aria-label="Add committee member"
          className="bg-soft flex flex-col gap-1 rounded-[22px] p-3"
        >
          {free.length === 0 ? (
            <p className="text-mute text-sm">
              Everyone at this account is already on the committee. Add a contact to the account
              first.
            </p>
          ) : (
            <>
              <label className="flex flex-col gap-1.5">
                <span
                  className={cn("text-[13px] font-semibold", errors.contactId && "text-danger")}
                >
                  Contact
                </span>
                <select name="contactId" defaultValue="" className={selectClass}>
                  <option value="">Pick a contact</option>
                  {free.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                {errors.contactId && (
                  <span className="text-danger pl-1 text-xs">{errors.contactId}</span>
                )}
              </label>
              <RoleSelect error={errors.role} />
              <label className="flex items-center gap-2 pt-2 text-sm">
                <input type="checkbox" name="engaged" className="accent-ink size-4" />
                Engaged
              </label>
            </>
          )}
          <div className="mt-3 flex gap-2">
            {free.length > 0 && (
              <AppButton type="submit" size="sm" loading={saving}>
                Add member
              </AppButton>
            )}
            <AppButton
              type="button"
              size="sm"
              variant="secondary"
              onClick={close}
              disabled={saving}
            >
              Cancel
            </AppButton>
          </div>
        </form>
      )}

      {editing && (
        <form
          key={editing.id}
          onSubmit={submitEdit}
          noValidate
          aria-label={`Edit ${editing.name}`}
          className="bg-soft flex flex-col gap-1 rounded-[22px] p-3"
        >
          <p className="text-sm font-semibold">{editing.name}</p>
          <RoleSelect defaultValue={editing.role} error={errors.role} />
          <label className="flex items-center gap-2 pt-2 text-sm">
            <input
              type="checkbox"
              name="engaged"
              defaultChecked={editing.engaged}
              className="accent-ink size-4"
            />
            Engaged
          </label>
          <div className="mt-3 flex flex-wrap gap-2">
            <AppButton type="submit" size="sm" loading={saving}>
              Save member
            </AppButton>
            <AppButton
              type="button"
              size="sm"
              variant="destructive"
              disabled={saving}
              onClick={() =>
                save(() => removeCommitteeMemberAction(editing.id), "Removed from the committee")
              }
            >
              Remove from committee
            </AppButton>
            <AppButton
              type="button"
              size="sm"
              variant="secondary"
              onClick={close}
              disabled={saving}
            >
              Cancel
            </AppButton>
          </div>
        </form>
      )}
    </CommitteeMap>
  );
}
