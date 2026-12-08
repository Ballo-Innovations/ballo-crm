"use client";

import { useRef, useState, useTransition } from "react";
import { Copy, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { DataTable, type Column } from "@/components/shared/data-table";
import { EmptyState, ErrorState, GhostRows, LoaderPill } from "@/components/shared/page-states";
import { useFormat } from "@/components/shared/organisation-locale";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { createIntakeLinkAction, setIntakeLinkActiveAction } from "@/modules/leadgen/links/actions";
import type { IntakeLinkRow } from "@/modules/leadgen/links/queries";
import type { LinkState } from "@/modules/leadgen/links/service";

const STATE_LABEL: Record<LinkState, string> = { OPEN: "On", OFF: "Off", EXPIRED: "Expired" };

/** The partner's referrals on /leads. */
const leadsHref = (label: string) =>
  `/leads?${new URLSearchParams({ channel: "REFERRAL", partner: label })}`;

const COLUMNS: Column<IntakeLinkRow>[] = [
  {
    key: "label",
    header: "Partner",
    cell: (r) => (
      <span className="min-w-0 leading-tight">
        <span className="block truncate font-semibold">{r.label}</span>
        {r.ownerName && (
          <span className="text-mute block truncate text-xs font-normal">Owner: {r.ownerName}</span>
        )}
      </span>
    ),
  },
  { key: "state", header: "Link", cell: (r) => <Pill>{STATE_LABEL[r.state]}</Pill> },
  {
    key: "leads",
    header: "Referrals",
    numeric: true,
    cell: (r) =>
      r.leads ? (
        <Link className="underline underline-offset-2" href={leadsHref(r.label)}>
          {r.leads}
        </Link>
      ) : (
        0
      ),
  },
  { key: "conversions", header: "Converted", numeric: true, cell: (r) => r.conversions },
  {
    key: "expiresAt",
    header: "Expires",
    lowPriority: true,
    cell: (r) =>
      r.expiresAt ? <Day at={r.expiresAt} /> : <span className="text-mute">Never</span>,
  },
];

function Day({ at }: { at: Date | string }) {
  return <>{useFormat().day(at)}</>;
}

/** Shown while the partner list loads. */
export function PartnersLoading() {
  return (
    <section
      aria-busy
      className="bg-card rounded-card flex flex-col items-start gap-4 p-4 md:p-[26px]"
    >
      <LoaderPill label="Loading partners" />
      <div className="w-full">
        <GhostRows count={4} />
      </div>
    </section>
  );
}

/**
 * Settings, Partners (E13-19): referral links for partners. A manager creates one (name, owner,
 * optional expiry), copies its address once, and can turn it off or on. Each row shows the
 * referrals the partner sent and how many converted; the count opens them on /leads.
 */
export function PartnersTab({
  rows,
  owners,
  base,
}: {
  rows: IntakeLinkRow[] | "error";
  owners: { id: string; name: string }[];
  /** The app's address, to show the full link. */
  base: string;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();

  if (rows === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't load the partners" onRetry={() => router.refresh()} />
      </section>
    );
  }

  function toggle(r: IntakeLinkRow, active: boolean) {
    if (r.active === active) return;
    start(async () => {
      const res = await setIntakeLinkActiveAction(r.id, active);
      if (res.ok) {
        notify.success(active ? "Link turned on" : "Link turned off");
        router.refresh();
      } else notify.error(res.error.message);
    });
  }

  return (
    <section
      aria-labelledby="partners-h"
      aria-busy={busy || undefined}
      className="bg-card rounded-card flex min-w-0 flex-col gap-4 p-4 md:p-[26px]"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="partners-h" className="text-lg font-semibold">
          Partners and referral links
        </h2>
        <p className="text-mute text-sm">
          {rows.length} {rows.length === 1 ? "partner" : "partners"}
        </p>
      </div>
      <p className="text-mute text-sm">
        Give a partner their own link. What they send through it becomes a Referral lead with the
        partner as its campaign. They see only a thank you, never your CRM.
      </p>
      <CreateForm owners={owners} base={base} />
      {rows.length === 0 ? (
        <EmptyState
          title="No partners yet"
          text="Create a referral link above and send it to your partner."
          actions={null}
        />
      ) : (
        <DataTable
          label="Partners"
          rows={rows}
          columns={COLUMNS}
          getRowId={(r) => r.id}
          rowActions={[
            { label: "Turn link off", danger: true, onSelect: (r) => toggle(r, false) },
            { label: "Turn link on", onSelect: (r) => toggle(r, true) },
          ]}
        />
      )}
    </section>
  );
}

function CreateForm({ owners, base }: { owners: { id: string; name: string }[]; base: string }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [created, setCreated] = useState<string | null>(null);
  const [saving, start] = useTransition();

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    start(async () => {
      const res = await createIntakeLinkAction({ ...input, kind: "PARTNER" });
      if (res.ok) {
        setErrors({});
        form.current?.reset();
        setCreated(`${base}${res.data.path}`);
        router.refresh();
        return;
      }
      setErrors(res.error.fields ?? {});
      if (!res.error.fields) notify.error(res.error.message);
    });
  }

  return (
    <>
      <form
        ref={form}
        aria-label="Create a referral link"
        onSubmit={submit}
        noValidate
        className="grid grid-cols-1 items-end gap-x-3 md:grid-cols-[minmax(0,1fr)_200px_190px_auto]"
      >
        <PillField name="label" label="Partner name" error={errors.label} />
        <label className="flex flex-col gap-1.5 pt-[22px]">
          <span className="sr-only">Owner</span>
          <select
            name="ownerId"
            aria-label="Owner"
            defaultValue=""
            className="bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none"
          >
            <option value="">No owner</option>
            {owners.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          {errors.ownerId && <span className="text-danger pl-1 text-xs">{errors.ownerId}</span>}
        </label>
        <PillField
          name="expiresOn"
          type="date"
          label="Expires (optional)"
          error={errors.expiresOn}
        />
        <AppButton type="submit" icon={Plus} loading={saving} className="mt-3 md:mt-0">
          Create link
        </AppButton>
      </form>
      {created && <CreatedLink url={created} onDone={() => setCreated(null)} />}
    </>
  );
}

/** The new link, shown once: only its hash is kept, so it cannot be shown again. */
function CreatedLink({ url, onDone }: { url: string; onDone: () => void }) {
  return (
    <div role="status" className="bg-main flex flex-col gap-2 rounded-2xl p-4">
      <p className="text-sm font-semibold">Copy this link now: it is shown only once.</p>
      <code className="bg-card block rounded-xl px-3 py-2 text-[13px] break-all">{url}</code>
      <div className="flex flex-wrap gap-2">
        <AppButton
          size="sm"
          icon={Copy}
          onClick={() =>
            navigator.clipboard
              .writeText(url)
              .then(() => notify.success("Link copied"))
              .catch(() => notify.error("Couldn't copy. Select the link and copy it."))
          }
        >
          Copy link
        </AppButton>
        <AppButton size="sm" variant="ghost" onClick={onDone}>
          Done
        </AppButton>
      </div>
    </div>
  );
}
