"use client";

import { useState, useTransition } from "react";
import { Info, MapPin, Plus, Users } from "lucide-react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DockedDrawer, DrawerActions, useOpenParam } from "@/components/shared/docked-drawer";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { EmptyState, ErrorState, GhostRows, LoaderPill } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { cn } from "@/lib/utils";
import {
  deleteTeamAction,
  deleteTerritoryAction,
  saveTeamAction,
  saveTerritoryAction,
  setMemberTeamAction,
} from "@/modules/teams/actions";
import { teamSubtree } from "@/modules/teams/service";
import type { TeamRow, TeamsSettings, TerritoryRow } from "@/modules/teams/types";

const SELECT =
  "bg-soft focus:border-ink focus:bg-card h-[50px] w-full min-w-0 rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none";
const FIX_TOAST = "team-form-errors";

const ROLE_WORD: Record<string, string> = {
  ADMIN: "Admin",
  MANAGER: "Manager",
  REP: "Rep",
  MARKETING: "Marketing",
  LEGAL: "Legal",
  READONLY: "Read only",
};

/**
 * Settings, Teams (E18-02, ADMIN only): teams with a manager and members, nested under each
 * other, and territories by region and sector. A manager of a team sees and manages only the
 * records of that team and the teams below it.
 */
export function TeamsTab({ view }: { view: TeamsSettings | "error" }) {
  const router = useRouter();
  if (view === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState
          title="Couldn't load the teams"
          text="The server didn't respond. Your teams are safe: try again in a moment."
          onRetry={() => router.refresh()}
        />
      </section>
    );
  }
  return <TeamsView view={view} />;
}

function TeamsView({ view }: { view: TeamsSettings }) {
  const [openId, setOpenId] = useOpenParam();
  const close = () => setOpenId(null);
  const [kind, id] = (openId ?? "").split(":");
  const team = kind === "team" ? view.teams.find((t) => t.id === id) : undefined;
  const territory = kind === "territory" ? view.territories.find((t) => t.id === id) : undefined;
  const unplaced = view.people.filter((p) => p.active && !p.teamId).length;

  return (
    <>
      <section
        aria-labelledby="teams-heading"
        className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="teams-heading" className="text-lg font-semibold">
              Teams
            </h2>
            <p className="text-mute mt-1 max-w-[720px] text-sm leading-normal">
              Put people in teams and give each team a manager. A manager sees and manages the
              records of their team and of every team nested below it; a manager of no team sees
              everything. Moving someone to another team never changes who owns their records.
            </p>
          </div>
          <AppButton onClick={() => setOpenId("team:new")}>
            <Plus aria-hidden className="size-4" /> New team
          </AppButton>
        </div>
        {view.teams.length === 0 ? (
          <EmptyState
            title="No teams yet"
            text="Without teams every manager sees the whole organisation and every rep sees only their own records."
            actions={
              <AppButton onClick={() => setOpenId("team:new")}>Create the first team</AppButton>
            }
          />
        ) : (
          <ul aria-label="Teams" className="divide-line flex flex-col divide-y">
            {view.teams.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => setOpenId(`team:${t.id}`)}
                  className="hover:bg-soft focus-visible:bg-soft flex w-full flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl px-3 py-3 text-left outline-none"
                  style={{ paddingLeft: 12 + t.depth * 24 }}
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2 font-semibold">
                    {t.depth > 0 && (
                      <span aria-hidden className="text-mute font-normal">
                        └
                      </span>
                    )}
                    <span className="truncate">{t.name}</span>
                  </span>
                  <span className="text-mute text-sm">
                    {t.managerName ? `Manager: ${t.managerName}` : "No manager"}
                  </span>
                  <Pill>
                    <Users aria-hidden className="size-3.5" />
                    {t.members.length} {t.members.length === 1 ? "person" : "people"}
                  </Pill>
                  {t.territories.length > 0 && (
                    <Pill>
                      <MapPin aria-hidden className="size-3.5" />
                      {t.territories.join(", ")}
                    </Pill>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
        {view.teams.length > 0 && unplaced > 0 && (
          <p className="text-mute flex items-center gap-2 text-sm">
            <Info aria-hidden className="size-4 shrink-0" />
            {unplaced} active {unplaced === 1 ? "person is" : "people are"} in no team. Open a team
            to add them.
          </p>
        )}
      </section>

      <section
        aria-labelledby="territories-heading"
        className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="territories-heading" className="text-lg font-semibold">
              Territories
            </h2>
            <p className="text-mute mt-1 max-w-[720px] text-sm leading-normal">
              Regions and sectors a team works. Lead assignment rules can send new leads from a
              territory to its team.
            </p>
          </div>
          <AppButton variant="secondary" onClick={() => setOpenId("territory:new")}>
            <Plus aria-hidden className="size-4" /> New territory
          </AppButton>
        </div>
        {view.territories.length === 0 ? (
          <p className="text-mute text-sm">No territories yet.</p>
        ) : (
          <ul aria-label="Territories" className="divide-line flex flex-col divide-y">
            {view.territories.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => setOpenId(`territory:${t.id}`)}
                  className="hover:bg-soft focus-visible:bg-soft flex w-full flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl px-3 py-3 text-left outline-none"
                >
                  <span className="min-w-0 flex-1 truncate font-semibold">{t.name}</span>
                  <span className="text-mute text-sm">
                    {[
                      t.regions.join(", "),
                      t.sectors
                        .map((k) => view.sectors.find((s) => s.key === k)?.name ?? k)
                        .join(", "),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  <Pill>{t.teamName ?? "No team"}</Pill>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <DockedDrawer
        open={kind === "team" && (id === "new" || !!team)}
        onClose={close}
        record={false}
        title={team ? team.name : "New team"}
        subtitle={team ? "Edit the team, its manager and its people" : "Name it, then add people"}
      >
        {kind === "team" && (id === "new" || team) && (
          <TeamForm key={id} team={team} view={view} onDone={close} />
        )}
      </DockedDrawer>
      <DockedDrawer
        open={kind === "territory" && (id === "new" || !!territory)}
        onClose={close}
        record={false}
        title={territory ? territory.name : "New territory"}
        subtitle="Regions and sectors, and the team that works them"
      >
        {kind === "territory" && (id === "new" || territory) && (
          <TerritoryForm key={id} territory={territory} view={view} onDone={close} />
        )}
      </DockedDrawer>
    </>
  );
}

function TeamForm({
  team,
  view,
  onDone,
}: {
  team: TeamRow | undefined;
  view: TeamsSettings;
  onDone: () => void;
}) {
  const router = useRouter();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [members, setMembers] = useState<Set<string>>(
    () => new Set(team?.members.map((m) => m.id) ?? []),
  );
  const [confirming, setConfirming] = useState(false);
  const [saving, start] = useTransition();
  // A team cannot sit inside itself or a team below it.
  const blocked = team ? teamSubtree(view.teams, [team.id]) : new Set<string>();
  const managers = view.people.filter(
    (p) => p.active && (p.role === "MANAGER" || p.role === "ADMIN"),
  );
  const teamName = (teamId: string | null) => view.teams.find((t) => t.id === teamId)?.name ?? null;

  const submit = (fd: FormData) =>
    start(async () => {
      const res = await saveTeamAction({
        id: team?.id,
        name: String(fd.get("name") ?? ""),
        managerId: String(fd.get("managerId") ?? ""),
        parentTeamId: String(fd.get("parentTeamId") ?? ""),
      });
      if (!res.ok) {
        setErrors(res.error.fields ?? {});
        if (res.error.fields) notify.error("Fix the highlighted fields", { id: FIX_TOAST });
        else notify.error(res.error.message);
        return;
      }
      notify.dismiss(FIX_TOAST);
      // Then the people whose box changed, one audited move each.
      const before = new Set(team?.members.map((m) => m.id) ?? []);
      const changes = view.people.filter((p) => members.has(p.id) !== before.has(p.id));
      for (const p of changes) {
        const moved = await setMemberTeamAction({
          userId: p.id,
          teamId: members.has(p.id) ? res.data.id : null,
        });
        if (!moved.ok) {
          notify.error(`Couldn't move ${p.name}: ${moved.error.message}`);
          router.refresh();
          return;
        }
      }
      notify.success(team ? "Team saved" : "Team created");
      router.refresh();
      onDone();
    });

  const remove = () =>
    start(async () => {
      if (!team) return;
      const res = await deleteTeamAction({ id: team.id });
      setConfirming(false);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      notify.success(`${team.name} deleted`);
      router.refresh();
      onDone();
    });

  return (
    <form
      aria-label={team ? `Edit ${team.name}` : "New team"}
      noValidate
      className="flex flex-col gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        submit(new FormData(e.currentTarget));
      }}
    >
      <PillField
        name="name"
        label="Team name"
        defaultValue={team?.name}
        error={errors.name}
        autoComplete="off"
        required
      />
      <label className="flex flex-col gap-1.5 pt-3">
        <span className={cn("text-[13px] font-semibold", errors.managerId && "text-danger")}>
          Manager
        </span>
        <select
          name="managerId"
          defaultValue={team?.managerId ?? ""}
          aria-invalid={errors.managerId ? true : undefined}
          className={cn(SELECT, errors.managerId && "border-danger")}
        >
          <option value="">No manager</option>
          {managers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({ROLE_WORD[p.role]})
            </option>
          ))}
        </select>
        <span className={cn("pl-1 text-xs", errors.managerId ? "text-danger" : "text-mute")}>
          {errors.managerId ??
            "A manager sees this team's records and those of the teams below it."}
        </span>
      </label>
      <label className="flex flex-col gap-1.5 pt-3">
        <span className={cn("text-[13px] font-semibold", errors.parentTeamId && "text-danger")}>
          Inside team
        </span>
        <select
          name="parentTeamId"
          defaultValue={team?.parentTeamId ?? ""}
          aria-invalid={errors.parentTeamId ? true : undefined}
          className={cn(SELECT, errors.parentTeamId && "border-danger")}
        >
          <option value="">None (a top team)</option>
          {view.teams
            .filter((t) => !blocked.has(t.id))
            .map((t) => (
              <option key={t.id} value={t.id}>
                {"  ".repeat(t.depth)}
                {t.name}
              </option>
            ))}
        </select>
        {errors.parentTeamId && (
          <span className="text-danger pl-1 text-xs">{errors.parentTeamId}</span>
        )}
      </label>

      <fieldset className="mt-4 flex flex-col gap-1">
        <legend className="text-[13px] font-semibold">People in this team</legend>
        <p className="text-mute pb-1 text-xs">
          A person is in one team. Ticking someone from another team moves them here; their records
          stay theirs.
        </p>
        <ul className="flex flex-col">
          {view.people
            .filter((p) => p.active)
            .map((p) => {
              const elsewhere = p.teamId && p.teamId !== team?.id ? teamName(p.teamId) : null;
              const boxId = `member-${p.id}`;
              return (
                <li key={p.id} className="flex items-center gap-3 rounded-xl px-1 py-2">
                  <KitCheckbox
                    id={boxId}
                    checked={members.has(p.id)}
                    onChange={() =>
                      setMembers((all) => {
                        const next = new Set(all);
                        if (next.has(p.id)) next.delete(p.id);
                        else next.add(p.id);
                        return next;
                      })
                    }
                  />
                  <label htmlFor={boxId} className="flex min-w-0 flex-1 flex-wrap gap-x-2">
                    <span className="truncate font-medium">{p.name}</span>
                    <span className="text-mute text-sm">
                      {ROLE_WORD[p.role]}
                      {elsewhere ? ` · now in ${elsewhere}` : ""}
                    </span>
                  </label>
                </li>
              );
            })}
        </ul>
      </fieldset>

      <DrawerActions>
        {team ? (
          <AppButton
            type="button"
            variant="secondary"
            onClick={() => setConfirming(true)}
            disabled={saving}
          >
            Delete team
          </AppButton>
        ) : (
          <AppButton type="button" variant="secondary" onClick={onDone} disabled={saving}>
            Cancel
          </AppButton>
        )}
        <AppButton type="submit" loading={saving}>
          {team ? "Save team" : "Create team"}
        </AppButton>
      </DrawerActions>
      {team && (
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          title={`Delete ${team.name}?`}
          description="Its people are left without a team and keep their records. Teams inside it move up one level; its territories are left without a team."
          actionLabel="Delete team"
          destructive
          busy={saving}
          onConfirm={remove}
        />
      )}
    </form>
  );
}

function TerritoryForm({
  territory,
  view,
  onDone,
}: {
  territory: TerritoryRow | undefined;
  view: TeamsSettings;
  onDone: () => void;
}) {
  const router = useRouter();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sectors, setSectors] = useState<Set<string>>(() => new Set(territory?.sectors ?? []));
  const [confirming, setConfirming] = useState(false);
  const [saving, start] = useTransition();

  const submit = (fd: FormData) =>
    start(async () => {
      const regions = String(fd.get("regions") ?? "")
        .split(",")
        .map((r) => r.trim())
        .filter(Boolean);
      const res = await saveTerritoryAction({
        id: territory?.id,
        name: String(fd.get("name") ?? ""),
        regions,
        sectors: [...sectors],
        teamId: String(fd.get("teamId") ?? ""),
      });
      if (!res.ok) {
        setErrors(res.error.fields ?? {});
        if (res.error.fields) notify.error("Fix the highlighted fields", { id: FIX_TOAST });
        else notify.error(res.error.message);
        return;
      }
      notify.dismiss(FIX_TOAST);
      notify.success(territory ? "Territory saved" : "Territory created");
      router.refresh();
      onDone();
    });

  const remove = () =>
    start(async () => {
      if (!territory) return;
      const res = await deleteTerritoryAction({ id: territory.id });
      setConfirming(false);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      notify.success(`${territory.name} deleted`);
      router.refresh();
      onDone();
    });

  return (
    <form
      aria-label={territory ? `Edit ${territory.name}` : "New territory"}
      noValidate
      className="flex flex-col gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        submit(new FormData(e.currentTarget));
      }}
    >
      <PillField
        name="name"
        label="Territory name"
        defaultValue={territory?.name}
        error={errors.name}
        autoComplete="off"
      />
      <PillField
        name="regions"
        label="Regions"
        defaultValue={territory?.regions.join(", ")}
        help="Separate with commas, for example Lusaka, Central."
        error={errors.regions}
        autoComplete="off"
      />
      <fieldset className="mt-3 flex flex-col gap-1">
        <legend className={cn("text-[13px] font-semibold", errors.sectors && "text-danger")}>
          Sectors
        </legend>
        <div className="flex flex-wrap gap-2 pt-1">
          {view.sectors.map((s) => {
            const on = sectors.has(s.key);
            return (
              <button
                key={s.key}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  setSectors((all) => {
                    const next = new Set(all);
                    if (next.has(s.key)) next.delete(s.key);
                    else next.add(s.key);
                    return next;
                  })
                }
                className={cn(
                  "rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors",
                  on ? "bg-ink text-shell" : "bg-soft hover:bg-line",
                )}
              >
                {s.name}
              </button>
            );
          })}
        </div>
        {errors.sectors && <span className="text-danger pl-1 text-xs">{errors.sectors}</span>}
      </fieldset>
      <label className="flex flex-col gap-1.5 pt-3">
        <span className={cn("text-[13px] font-semibold", errors.teamId && "text-danger")}>
          Worked by
        </span>
        <select
          name="teamId"
          defaultValue={territory?.teamId ?? ""}
          className={cn(SELECT, errors.teamId && "border-danger")}
        >
          <option value="">No team</option>
          {view.teams.map((t) => (
            <option key={t.id} value={t.id}>
              {"  ".repeat(t.depth)}
              {t.name}
            </option>
          ))}
        </select>
        {errors.teamId && <span className="text-danger pl-1 text-xs">{errors.teamId}</span>}
      </label>
      <DrawerActions>
        {territory ? (
          <AppButton
            type="button"
            variant="secondary"
            onClick={() => setConfirming(true)}
            disabled={saving}
          >
            Delete territory
          </AppButton>
        ) : (
          <AppButton type="button" variant="secondary" onClick={onDone} disabled={saving}>
            Cancel
          </AppButton>
        )}
        <AppButton type="submit" loading={saving}>
          {territory ? "Save territory" : "Create territory"}
        </AppButton>
      </DrawerActions>
      {territory && (
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          title={`Delete ${territory.name}?`}
          description="Assignment rules stop sending leads to its team. Teams and records are not changed."
          actionLabel="Delete territory"
          destructive
          busy={saving}
          onConfirm={remove}
        />
      )}
    </form>
  );
}

/** While the teams are read. */
export function TeamsLoading() {
  return (
    <section
      aria-busy
      className="bg-card rounded-card flex flex-col items-start gap-4 p-4 md:p-[26px]"
    >
      <LoaderPill label="Loading teams" />
      <div className="w-full">
        <GhostRows count={5} />
      </div>
    </section>
  );
}
