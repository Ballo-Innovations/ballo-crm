"use client";

import { useRef, useState, useTransition } from "react";
import { Mail, MailX, MessageSquareText, Plus, Send, UserX } from "lucide-react";
import { useRouter } from "next/navigation";

import { FilledNote, useFill } from "@/components/assist/form-assist";
import { FORM_VIEW, InputViews, SayView, useAssistFill } from "@/components/assist/input-views";
import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DataTable, type Column } from "@/components/shared/data-table";
import {
  DockedDrawer,
  DockedSplit,
  DrawerActions,
  useOpenParam,
} from "@/components/shared/docked-drawer";
import { EmptyState, ErrorState } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { changeUserAction, createUserAction } from "@/modules/cims/actions";
import { ROLE_LABEL, ROLE_OPTIONS, type UserRow } from "@/modules/cims/types";
import {
  inviteMemberAction,
  resendInviteAction,
  revokeInviteAction,
} from "@/modules/organisations/actions";
import type { InviteRow } from "@/modules/organisations/types";

const COLUMNS: Column<UserRow>[] = [
  {
    key: "name",
    header: "Name",
    cell: (u) => (
      <span className="min-w-0 leading-tight">
        <span data-user-name className="block truncate">
          {u.name}
        </span>
        <span className="text-mute block truncate text-xs font-normal">{u.email}</span>
      </span>
    ),
  },
  {
    key: "role",
    header: "Role",
    cell: (u) => <Pill strong={u.role === "ADMIN"}>{ROLE_LABEL[u.role]}</Pill>,
  },
  { key: "team", header: "Team", lowPriority: true, cell: (u) => u.team ?? "-" },
  {
    key: "status",
    header: "Status",
    cell: (u) => (u.active ? <Pill>Active</Pill> : <Pill className="text-mute">Deactivated</Pill>),
  },
];

/**
 * Settings, Users & Roles (E8-01): list, add, change role, deactivate. Invitations by email and
 * the list of pending ones are E12-13. ADMIN only.
 */
export function UsersTab({
  users,
  invites,
  meId,
  teamNames = [],
}: {
  users: UserRow[] | "error";
  invites: InviteRow[] | "error";
  meId: string;
  /** Every team in the organisation (Settings, Teams), offered in the Team field. */
  teamNames?: string[];
}) {
  const router = useRouter();
  const [openId, setOpenId] = useOpenParam();

  if (users === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't load the users" onRetry={() => router.refresh()} />
      </section>
    );
  }
  const current = users.find((u) => u.id === openId) ?? null;

  return (
    <DockedSplit>
      <section className="bg-card rounded-card min-w-0 flex-1 p-4 md:p-[26px]">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-mute text-sm">
            {users.filter((u) => u.active).length} active of {users.length}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <AppButton variant="secondary" icon={Mail} onClick={() => setOpenId("invite")}>
              Invite by email
            </AppButton>
            <AppButton variant="hero" icon={Plus} onClick={() => setOpenId("new")}>
              Add user
            </AppButton>
          </div>
        </div>
        {/* Above the table: with more than a handful of users it would sit below the fold. */}
        <PendingInvites invites={invites} onInvite={() => setOpenId("invite")} />
        {users.length === 0 ? (
          <EmptyState
            title="No users yet"
            text="Add the first person to give them a role."
            actions={null}
          />
        ) : (
          <DataTable
            label="Users"
            rows={users}
            columns={COLUMNS}
            getRowId={(u) => u.id}
            openId={openId}
            onRowClick={(u) => setOpenId(u.id)}
            compact={!!openId}
          />
        )}
      </section>
      <DockedDrawer
        open={!!openId}
        onClose={() => setOpenId(null)}
        title={
          openId === "new"
            ? "New user"
            : openId === "invite"
              ? "Invite by email"
              : (current?.name ?? "User")
        }
        subtitle={
          openId === "invite" ? "They choose their own password from the link." : current?.email
        }
      >
        {openId === "new" ? (
          <NewUserForm onDone={() => setOpenId(null)} teams={teamsOf(users, teamNames)} />
        ) : openId === "invite" ? (
          <InviteForm onDone={() => setOpenId(null)} teams={teamsOf(users, teamNames)} />
        ) : current ? (
          <UserEditor key={current.id} user={current} isMe={current.id === meId} />
        ) : (
          openId && (
            <EmptyState
              title="User not available"
              text="They may have been removed."
              actions={null}
            />
          )
        )}
      </DockedDrawer>
    </DockedSplit>
  );
}

const FIX_TOAST = "user-form-errors";

/** The organisation's teams by name, for the Team field's suggestions and for Say it. */
function teamsOf(users: UserRow[], teamNames: string[]): string[] {
  const inUse = users.map((u) => u.team).filter((t): t is string => !!t);
  return [...new Set([...teamNames, ...inUse])].sort();
}

function TeamKeys({ teams }: { teams: string[] }) {
  return (
    <datalist id="user-team-keys">
      {teams.map((t) => (
        <option key={t} value={t} />
      ))}
    </datalist>
  );
}
const FILL_NAMES = ["name", "email", "teamId"] as const;
const FILL_LABELS = { name: "Name", email: "Work email", teamId: "Team", role: "Role" };

/**
 * "Say it" on the user and invite forms (design system, "AI input modes on forms"): one sentence
 * fills the form, which then opens to check. The form view stays available, and opens on errors.
 */
function useSayIt(setRole: (role: string) => void, teams: string[]) {
  const formRef = useRef<HTMLFormElement>(null);
  const filler = useFill(formRef, FILL_NAMES);
  const [view, setView] = useState("say");
  const ai = useAssistFill("invite", (values, source) => {
    filler.apply(values, source);
    if (values.role) setRole(values.role);
    setView(FORM_VIEW);
  });
  const say = (example: string) => ({
    key: "say",
    label: "Say it",
    icon: MessageSquareText,
    content: (
      <SayView
        placeholder={example}
        pending={ai.pending}
        onText={(t) => ai.fill(t, { teams: teams.join(",").slice(0, 200) })}
      />
    ),
  });
  return { formRef, filler, view, setView, say };
}

function NewUserForm({ onDone, teams }: { onDone: () => void; teams: string[] }) {
  const [role, setRole] = useState("REP");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();
  const sayIt = useSayIt(setRole, teams);
  return (
    <InputViews
      view={sayIt.view}
      onViewChange={sayIt.setView}
      views={[sayIt.say("For example: add Peter Zulu, peter@luangwanet.co.zm, as a sales manager")]}
      form={
        <form
          ref={sayIt.formRef}
          aria-label="New user"
          noValidate
          className="flex flex-col gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const input = {
              name: String(fd.get("name") ?? ""),
              email: String(fd.get("email") ?? ""),
              teamId: String(fd.get("teamId") ?? ""),
              password: String(fd.get("password") ?? ""),
              role,
            };
            start(async () => {
              const res = await createUserAction(input);
              if (res.ok) {
                notify.dismiss(FIX_TOAST);
                notify.success("User added");
                onDone();
                return;
              }
              setErrors(res.error.fields ?? {});
              if (res.error.fields) {
                sayIt.setView(FORM_VIEW);
                notify.error("Fix the highlighted fields", { id: FIX_TOAST });
              } else notify.error(res.error.message);
            });
          }}
        >
          <FilledNote
            filled={sayIt.filler.filled}
            labels={FILL_LABELS}
            onUndo={sayIt.filler.undo}
          />
          <PillField name="name" label="Name" error={errors.name} />
          <PillField name="email" type="email" label="Work email" error={errors.email} />
          <PillField
            name="teamId"
            label="Team (optional)"
            list="user-team-keys"
            autoComplete="off"
            error={errors.teamId}
          />
          <TeamKeys teams={teams} />
          <PillField
            name="password"
            type="password"
            label="First password"
            autoComplete="new-password"
            help="At least 10 characters. Pass it on privately."
            error={errors.password}
          />
          <RolePicker value={role} onChange={setRole} error={errors.role} />
          <DrawerActions>
            <AppButton type="button" variant="secondary" onClick={onDone} disabled={saving}>
              Cancel
            </AppButton>
            <AppButton type="submit" loading={saving}>
              Add user
            </AppButton>
          </DrawerActions>
        </form>
      }
    />
  );
}

/** Invite by email (E12-13): the person gets a link, and sets their own name and password. */
function InviteForm({ onDone, teams }: { onDone: () => void; teams: string[] }) {
  const [role, setRole] = useState("REP");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sending, start] = useTransition();
  const sayIt = useSayIt(setRole, teams);
  return (
    <InputViews
      view={sayIt.view}
      onViewChange={sayIt.setView}
      views={[sayIt.say("For example: invite joseph@luangwanet.co.zm as read only, finance")]}
      form={
        <form
          ref={sayIt.formRef}
          aria-label="Invite by email"
          noValidate
          className="flex flex-col gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const input = {
              email: String(fd.get("email") ?? ""),
              teamId: String(fd.get("teamId") ?? ""),
              role,
            };
            start(async () => {
              const res = await inviteMemberAction(input);
              if (res.ok) {
                notify.dismiss(FIX_TOAST);
                notify.success(`Invitation sent to ${res.data}`);
                onDone();
                return;
              }
              setErrors(res.error.fields ?? {});
              if (res.error.fields) {
                sayIt.setView(FORM_VIEW);
                notify.error("Fix the highlighted fields", { id: FIX_TOAST });
              } else notify.error(res.error.message);
            });
          }}
        >
          <FilledNote
            filled={sayIt.filler.filled}
            labels={FILL_LABELS}
            onUndo={sayIt.filler.undo}
          />
          <PillField
            name="email"
            type="email"
            label="Work email"
            help="We email a link that works once, for 7 days."
            error={errors.email}
          />
          <PillField
            name="teamId"
            label="Team (optional)"
            list="user-team-keys"
            autoComplete="off"
            error={errors.teamId}
          />
          <TeamKeys teams={teams} />
          <RolePicker value={role} onChange={setRole} error={errors.role} />
          <DrawerActions>
            <AppButton type="button" variant="secondary" onClick={onDone} disabled={sending}>
              Cancel
            </AppButton>
            <AppButton type="submit" icon={Send} loading={sending}>
              Send invitation
            </AppButton>
          </DrawerActions>
        </form>
      }
    />
  );
}

/** Invitations nobody has accepted yet: send again (a new link) or revoke. */
function PendingInvites({
  invites,
  onInvite,
}: {
  invites: InviteRow[] | "error";
  onInvite: () => void;
}) {
  const router = useRouter();
  const fmt = useFormat();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<InviteRow | null>(null);
  const [, start] = useTransition();

  function resend(invite: InviteRow) {
    setBusyId(invite.id);
    start(async () => {
      const res = await resendInviteAction(invite.id);
      if (res.ok) notify.success(`Invitation sent again to ${invite.email}`);
      else notify.error(res.error.message);
      setBusyId(null);
    });
  }

  function revoke(invite: InviteRow) {
    setBusyId(invite.id);
    start(async () => {
      const res = await revokeInviteAction(invite.id);
      if (res.ok) notify.success("Invitation revoked");
      else notify.error(res.error.message);
      setBusyId(null);
      setRevoking(null);
    });
  }

  return (
    <section aria-labelledby="pending-invites" className="border-line mb-5 border-b pb-4">
      <h2 id="pending-invites" className="text-[15px] font-semibold">
        Pending invitations
        {invites !== "error" && invites.length > 0 && (
          <span className="text-mute font-normal"> · {invites.length}</span>
        )}
      </h2>
      {invites === "error" ? (
        <ErrorState title="Couldn't load the invitations" onRetry={() => router.refresh()} />
      ) : invites.length === 0 ? (
        <p className="text-mute mt-2 text-sm">
          Nobody is waiting on an invitation.{" "}
          <button
            type="button"
            onClick={onInvite}
            className="text-ink font-semibold underline underline-offset-4"
          >
            Invite someone by email
          </button>
        </p>
      ) : (
        <ul aria-label="Pending invitations" className="divide-line mt-1 divide-y">
          {invites.map((invite) => (
            <li
              key={invite.id}
              data-invite-email={invite.email}
              className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3"
            >
              <span className="min-w-0 flex-1 basis-[220px] leading-tight">
                <span className="block truncate text-sm font-semibold">{invite.email}</span>
                <span className={cn("block text-xs", invite.expired ? "text-danger" : "text-mute")}>
                  {invite.expired
                    ? `Expired ${fmt.date(invite.expiresAt)}: send it again to renew the link`
                    : `Link works until ${fmt.date(invite.expiresAt)}`}
                  {invite.team ? ` · Team ${invite.team}` : ""}
                </span>
              </span>
              <Pill strong={invite.role === "ADMIN"}>{ROLE_LABEL[invite.role]}</Pill>
              <span className="flex items-center gap-1.5">
                <AppButton
                  size="sm"
                  variant="tertiary"
                  icon={Send}
                  aria-label={`Send again to ${invite.email}`}
                  loading={busyId === invite.id && !revoking}
                  disabled={busyId !== null}
                  onClick={() => resend(invite)}
                >
                  Send again
                </AppButton>
                <AppButton
                  size="sm"
                  variant="destructive"
                  aria-label={`Revoke invitation for ${invite.email}`}
                  disabled={busyId !== null}
                  onClick={() => setRevoking(invite)}
                >
                  Revoke
                </AppButton>
              </span>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(open) => !open && setRevoking(null)}
        destructive
        icon={MailX}
        title={`Revoke the invitation for ${revoking?.email ?? ""}?`}
        description="The link in their email stops working. You can invite them again later."
        actionLabel="Revoke"
        busyLabel="Revoking"
        busy={!!revoking && busyId === revoking.id}
        onConfirm={() => revoking && revoke(revoking)}
      />
    </section>
  );
}

function RolePicker({
  value,
  onChange,
  error,
  disabled,
}: {
  value: string;
  onChange: (role: string) => void;
  error?: string;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label="Role" className="flex flex-col gap-1.5 pt-3">
      <span className={cn("text-[13px] font-semibold", error && "text-danger")}>Role</span>
      <div className="flex flex-wrap gap-1.5">
        {ROLE_OPTIONS.map((r) => (
          <button
            key={r}
            type="button"
            role="radio"
            aria-checked={value === r}
            disabled={disabled}
            onClick={() => onChange(r)}
            className={cn(
              "rounded-full border px-3 py-1.5 text-[13px] transition-colors disabled:opacity-50",
              value === r ? "bg-ink text-shell border-ink" : "bg-soft border-line hover:border-ink",
            )}
          >
            {ROLE_LABEL[r]}
          </button>
        ))}
      </div>
      {error && <span className="text-danger text-xs">{error}</span>}
    </div>
  );
}

function UserEditor({ user, isMe }: { user: UserRow; isMe: boolean }) {
  const [busy, start] = useTransition();
  const [confirming, setConfirming] = useState(false);

  function change(input: { role?: string; active?: string }, done: string) {
    start(async () => {
      const res = await changeUserAction(user.id, input);
      if (res.ok) notify.success(done);
      else notify.error(res.error.message);
      setConfirming(false);
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-mute text-xs">Team</dt>
          <dd>{user.team ?? "None"}</dd>
        </div>
        <div>
          <dt className="text-mute text-xs">Status</dt>
          <dd>{user.active ? "Active" : "Deactivated: cannot sign in"}</dd>
        </div>
      </dl>
      <RolePicker
        value={user.role}
        disabled={busy || !user.active}
        onChange={(role) =>
          role !== user.role &&
          change({ role }, `Role changed to ${ROLE_LABEL[role as UserRow["role"]]}`)
        }
      />
      {user.active ? (
        <AppButton
          variant="destructive"
          icon={UserX}
          onClick={() => setConfirming(true)}
          disabled={busy}
        >
          Deactivate
        </AppButton>
      ) : (
        <AppButton
          variant="secondary"
          onClick={() => change({ active: "true" }, "User reactivated")}
          loading={busy}
        >
          Reactivate
        </AppButton>
      )}
      {isMe && <p className="text-mute text-xs">This is you.</p>}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        destructive
        icon={UserX}
        title={`Deactivate ${user.name}?`}
        description="They can no longer sign in. Their records and history stay; you can reactivate them later."
        actionLabel="Deactivate"
        busyLabel="Deactivating"
        busy={busy}
        onConfirm={() => change({ active: "false" }, "User deactivated")}
      />
    </div>
  );
}
