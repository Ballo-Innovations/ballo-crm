"use client";

import { useState, useTransition } from "react";
import { Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState, ErrorState } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { useFormat } from "@/components/shared/organisation-locale";
import { createApiKeyAction, revokeApiKeyAction } from "@/modules/cims/actions";
import { ROLE_LABEL, type ApiKeyRow, type UserRow } from "@/modules/cims/types";

/** Settings, API keys (E8-03): make a key (shown once), see when each was used, revoke. */
export function ApiKeysTab({
  keys,
  users,
  meId,
}: {
  keys: ApiKeyRow[] | "error";
  users: UserRow[];
  meId: string;
}) {
  const router = useRouter();
  const fmt = useFormat();
  const [adding, setAdding] = useState(false);
  const [fresh, setFresh] = useState<{ name: string; key: string } | null>(null);
  const [revoking, setRevoking] = useState<ApiKeyRow | null>(null);
  const [busy, start] = useTransition();

  if (keys === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't load the API keys" onRetry={() => router.refresh()} />
      </section>
    );
  }

  return (
    <section className="bg-card rounded-card flex min-w-0 flex-col gap-4 p-4 md:p-[26px]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-mute max-w-[520px] text-sm">
          Integrations call <code className="text-ink">/api/v1</code> with{" "}
          <code className="text-ink">Authorization: Bearer &lt;key&gt;</code>. A key acts as its
          owner, with their role and what they may see.
        </p>
        {!adding && (
          <AppButton variant="hero" icon={Plus} onClick={() => setAdding(true)}>
            New key
          </AppButton>
        )}
      </div>

      {fresh && (
        <div
          role="status"
          className="border-ink flex flex-col gap-2 rounded-[22px] border-[1.5px] p-4"
        >
          <p className="text-sm font-semibold">
            Copy the key for {fresh.name} now. It won&apos;t be shown again.
          </p>
          <div className="flex items-center gap-2">
            <code
              data-testid="new-api-key"
              className="bg-soft min-w-0 flex-1 truncate rounded-full px-4 py-2.5 text-sm"
            >
              {fresh.key}
            </code>
            <AppButton
              variant="secondary"
              icon={Copy}
              onClick={() => {
                void navigator.clipboard?.writeText(fresh.key);
                notify.success("Key copied");
              }}
            >
              Copy
            </AppButton>
          </div>
          <button
            type="button"
            className="text-mute self-start text-xs underline"
            onClick={() => setFresh(null)}
          >
            I&apos;ve stored it
          </button>
        </div>
      )}

      {adding && (
        <NewKeyForm
          users={users}
          meId={meId}
          onDone={(made) => {
            setAdding(false);
            if (made) setFresh(made);
          }}
        />
      )}

      {keys.length === 0 ? (
        <EmptyState
          title="No API keys yet"
          text="Make one for each integration, so you can revoke it on its own."
          actions={null}
        />
      ) : (
        <ul aria-label="API keys" className="flex flex-col gap-1.5">
          {keys.map((k) => (
            <li
              key={k.id}
              className="bg-soft flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3 text-sm"
            >
              <KeyRound aria-hidden className="text-mute size-4 shrink-0" />
              <span className="min-w-0 flex-1">
                <span data-api-key-name className="block truncate font-semibold">
                  {k.name}
                </span>
                <span className="text-mute block truncate text-xs">
                  {k.owner} · {ROLE_LABEL[k.ownerRole]} · made {fmt.dateTime(k.createdAt)} ·{" "}
                  {k.lastUsed ? `last used ${fmt.relative(k.lastUsed)}` : "never used"}
                </span>
              </span>
              <AppButton
                variant="destructive"
                size="sm"
                icon={Trash2}
                onClick={() => setRevoking(k)}
              >
                Revoke
              </AppButton>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(o) => !o && setRevoking(null)}
        destructive
        title={`Revoke ${revoking?.name ?? "this key"}?`}
        description="Calls with it stop working at once. This can't be undone; make a new key if you need one."
        actionLabel="Revoke"
        busyLabel="Revoking"
        busy={busy}
        onConfirm={() =>
          start(async () => {
            const res = revoking ? await revokeApiKeyAction(revoking.id) : null;
            if (res?.ok) notify.success("Key revoked");
            else if (res) notify.error(res.error.message);
            setRevoking(null);
          })
        }
      />
    </section>
  );
}

function NewKeyForm({
  users,
  meId,
  onDone,
}: {
  users: UserRow[];
  meId: string;
  onDone: (made: { name: string; key: string } | null) => void;
}) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();
  return (
    <form
      aria-label="New API key"
      noValidate
      className="bg-soft flex flex-col gap-1 rounded-[22px] p-4"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const name = String(fd.get("name") ?? "");
        const userId = String(fd.get("userId") ?? "");
        start(async () => {
          const res = await createApiKeyAction({ name, userId });
          if (res.ok) {
            notify.success("Key made");
            onDone({ name: name.trim(), key: res.data.key });
            return;
          }
          setErrors(res.error.fields ?? {});
          if (!res.error.fields) notify.error(res.error.message);
        });
      }}
    >
      <PillField
        name="name"
        label="Key name"
        help='What uses it, like "ERP sync".'
        error={errors.name}
        autoFocus
      />
      <label className="flex flex-col gap-1.5 pt-3">
        <span className="text-[13px] font-semibold">Acts as</span>
        <select
          name="userId"
          defaultValue={meId}
          className="bg-card focus:border-ink h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none"
        >
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name} ({ROLE_LABEL[u.role]})
            </option>
          ))}
        </select>
        {errors.userId && <span className="text-danger pl-1 text-xs">{errors.userId}</span>}
      </label>
      <div className="mt-4 flex gap-2">
        <AppButton type="submit" loading={saving}>
          Make key
        </AppButton>
        <AppButton type="button" variant="secondary" onClick={() => onDone(null)} disabled={saving}>
          Cancel
        </AppButton>
      </div>
    </form>
  );
}
