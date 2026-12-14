"use client";

// E21-17: the portal links of an account, on its page. Staff make a link for a person (or for
// the account as a whole), copy its address once, and withdraw it. It loads by itself, so the
// drawer only has to place it.

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Copy, Link2, Plus } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useFormat } from "@/components/shared/organisation-locale";
import { Pill } from "@/components/shared/pills";
import {
  createPortalLinkAction,
  listPortalLinksAction,
  revokePortalLinkAction,
} from "@/modules/portal/actions";
import { DEFAULT_PORTAL_DAYS, LINK_STATE_LABEL, PORTAL_DAYS } from "@/modules/portal/service";
import type { CreatedLink, PortalLinkRow, PortalLinksView } from "@/modules/portal/types";

const SELECT_CLASS =
  "bg-soft focus:border-ink focus:bg-card h-11 w-full rounded-full border-[1.5px] border-transparent px-4 text-sm outline-none";

type State =
  { status: "loading" } | { status: "error" } | { status: "ready"; data: PortalLinksView };

export function PortalPanel({ accountId }: { accountId: string }) {
  const fmt = useFormat();
  const [state, setState] = useState<State>({ status: "loading" });
  const [adding, setAdding] = useState(false);
  const [made, setMade] = useState<CreatedLink | null>(null);
  const [revoking, setRevoking] = useState<PortalLinkRow | null>(null);
  const [busy, start] = useTransition();
  const latest = useRef(0);

  const load = useCallback(async () => {
    const turn = ++latest.current;
    const res = await listPortalLinksAction(accountId).catch(() => null);
    if (turn !== latest.current) return;
    if (res?.ok) setState({ status: "ready", data: res.data });
    else setState((s) => (s.status === "ready" ? s : { status: "error" }));
  }, [accountId]);

  useEffect(() => {
    setState({ status: "loading" });
    setMade(null);
    setAdding(false);
    void load();
  }, [load]);

  if (state.status === "loading") return null;
  if (state.status === "error") {
    return (
      <section className="flex items-center justify-between gap-2" data-portal="error">
        <p className="text-mute text-sm">The portal links didn&apos;t load.</p>
        <AppButton size="sm" variant="tertiary" onClick={() => void load()}>
          Try again
        </AppButton>
      </section>
    );
  }
  const { links, contacts, canManage } = state.data;
  // Nothing to show someone who cannot make a link when none exist.
  if (!canManage && links.length === 0) return null;

  function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    start(async () => {
      const res = await createPortalLinkAction({
        accountId,
        contactId: String(data.get("contactId") ?? "") || null,
        days: String(data.get("days") ?? DEFAULT_PORTAL_DAYS),
      }).catch(() => null);
      if (res?.ok) {
        setMade(res.data);
        setAdding(false);
        void load();
      } else {
        notify.error((res && !res.ok && res.error.message) || "The link wasn't made. Try again.");
      }
    });
  }

  async function copy(url: string) {
    const full = url.startsWith("/") ? `${window.location.origin}${url}` : url;
    try {
      await navigator.clipboard.writeText(full);
      notify.success("Link copied");
    } catch {
      notify.error("Copying didn't work. Select the link and copy it by hand.");
    }
  }

  function revoke() {
    if (!revoking) return;
    start(async () => {
      const id = revoking.id;
      const res = await revokePortalLinkAction(id).catch(() => null);
      setRevoking(null);
      if (res?.ok) {
        // A link that no longer works is not offered for copying.
        setMade((m) => (m?.id === id ? null : m));
        notify.success("Link withdrawn");
        void load();
      } else {
        notify.error((res && !res.ok && res.error.message) || "That didn't save. Try again.");
      }
    });
  }

  return (
    <section aria-labelledby="portal-h" className="flex flex-col gap-2" data-portal="ready">
      <div className="flex items-center justify-between gap-2">
        <h3 id="portal-h" className="text-sm font-semibold">
          Customer portal
        </h3>
        {canManage && !adding && (
          <AppButton size="sm" variant="tertiary" icon={Plus} onClick={() => setAdding(true)}>
            New link
          </AppButton>
        )}
      </div>
      <p className="text-mute text-xs">
        A link shows the customer their invoices, payments and contracts, and lets them correct
        their own details. It needs no password, so send it only to the person it is for.
      </p>

      {made && (
        <div
          role="status"
          className="border-ink flex flex-col gap-2 rounded-2xl border-[1.5px] p-3"
        >
          <p className="text-sm font-semibold">
            {`Link made. Copy it now: it is not shown again. It works until ${fmt.day(made.expiresAt, { year: true })}.`}
          </p>
          <div className="flex items-center gap-2">
            <input
              readOnly
              aria-label="Portal link"
              value={made.url}
              onFocus={(e) => e.currentTarget.select()}
              className="bg-soft h-10 min-w-0 flex-1 rounded-full px-4 text-xs outline-none"
            />
            <AppButton size="sm" icon={Copy} onClick={() => void copy(made.url)}>
              Copy
            </AppButton>
          </div>
        </div>
      )}

      {adding && (
        <form
          onSubmit={create}
          aria-label="New portal link"
          className="bg-soft/60 flex flex-col gap-2 rounded-2xl p-3"
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold">Who it is for</span>
              <select
                name="contactId"
                defaultValue={contacts[0]?.id ?? ""}
                className={SELECT_CLASS}
              >
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                <option value="">The account as a whole</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold">It works for</span>
              <select
                name="days"
                defaultValue={String(DEFAULT_PORTAL_DAYS)}
                className={SELECT_CLASS}
              >
                {PORTAL_DAYS.map((d) => (
                  <option key={d} value={d}>
                    {`${d} days`}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <AppButton
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => setAdding(false)}
            >
              Cancel
            </AppButton>
            <AppButton size="sm" type="submit" icon={Link2} loading={busy}>
              Make link
            </AppButton>
          </div>
        </form>
      )}

      {links.length === 0 ? (
        !adding && !made && <p className="text-mute text-sm">No links yet.</p>
      ) : (
        <ul className="flex flex-col gap-1.5" aria-label="Portal links">
          {links.map((l) => (
            <li
              key={l.id}
              className="bg-soft flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3 py-2 text-sm"
            >
              <div className="min-w-0">
                <p className="font-medium">{l.contact?.name ?? "The account as a whole"}</p>
                <p className="text-mute text-xs">
                  {l.state === "active"
                    ? `Works until ${fmt.day(l.expiresAt, { year: true })}`
                    : `Made ${fmt.day(l.createdAt, { year: true })}`}
                  {l.lastSeenAt
                    ? ` · Last opened ${fmt.day(l.lastSeenAt, { year: true })}`
                    : " · Not opened yet"}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Pill strong={l.state === "active"}>{LINK_STATE_LABEL[l.state]}</Pill>
                {canManage && l.state === "active" && (
                  <AppButton size="sm" variant="tertiary" onClick={() => setRevoking(l)}>
                    Withdraw
                  </AppButton>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(o) => !o && setRevoking(null)}
        title="Withdraw this link?"
        description={`${revoking?.contact?.name ?? "Whoever has it"} will no longer be able to open the portal with it. You can make a new link at any time.`}
        actionLabel="Withdraw link"
        destructive
        icon={Link2}
        busy={busy}
        onConfirm={revoke}
      />
    </section>
  );
}
