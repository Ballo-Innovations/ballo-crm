"use client";

import { useState, useTransition } from "react";
import { Plus, UserX } from "lucide-react";
import { useRouter } from "next/navigation";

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
import { cn } from "@/lib/utils";
import { changeUserAction, createUserAction } from "@/modules/cims/actions";
import { ROLE_LABEL, ROLE_OPTIONS, type UserRow } from "@/modules/cims/types";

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
  { key: "team", header: "Team", lowPriority: true, cell: (u) => u.teamId ?? "-" },
  {
    key: "status",
    header: "Status",
    cell: (u) => (u.active ? <Pill>Active</Pill> : <Pill className="text-mute">Deactivated</Pill>),
  },
];

/** Settings, Users & Roles (E8-01): list, add, change role, deactivate. ADMIN only. */
export function UsersTab({ users, meId }: { users: UserRow[] | "error"; meId: string }) {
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
        <div className="mb-4 flex items-center justify-between gap-3">
          <p className="text-mute text-sm">
            {users.filter((u) => u.active).length} active of {users.length}
          </p>
          <AppButton variant="hero" icon={Plus} onClick={() => setOpenId("new")}>
            Add user
          </AppButton>
        </div>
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
        title={openId === "new" ? "New user" : (current?.name ?? "User")}
        subtitle={current?.email}
      >
        {openId === "new" ? (
          <NewUserForm onDone={() => setOpenId(null)} />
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

function NewUserForm({ onDone }: { onDone: () => void }) {
  const [role, setRole] = useState("REP");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();
  return (
    <form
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
          if (res.error.fields) notify.error("Fix the highlighted fields", { id: FIX_TOAST });
          else notify.error(res.error.message);
        });
      }}
    >
      <PillField name="name" label="Name" error={errors.name} autoFocus />
      <PillField name="email" type="email" label="Work email" error={errors.email} />
      <PillField name="teamId" label="Team (optional)" error={errors.teamId} />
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
          <dd>{user.teamId ?? "None"}</dd>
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
