"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Copy, FileText, Paperclip } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { GhostRows } from "@/components/shared/page-states";
import { cn } from "@/lib/utils";
import {
  getDealMaterialsAction,
  materialLinkForContactAction,
  materialOptionsAction,
  sendMaterialAction,
} from "@/modules/materials/actions";
import { KIND_LABEL, materialMessage } from "@/modules/materials/service";
import type { DealMaterials, MaterialRow } from "@/modules/materials/types";

type Load<T> = { status: "loading" } | { status: "error" } | { status: "ready"; data: T };

/**
 * Proof material (E15-09), in the deal drawer: the items that fit the deal's sector and
 * products, closest first, each sent as a link by email or SMS, or copied.
 */
export function MaterialsPanel({ dealId }: { dealId: string }) {
  const [state, setState] = useState<Load<DealMaterials>>({ status: "loading" });
  const [sending, setSending] = useState<string | null>(null);
  const [link, setLink] = useState<{ id: string; url: string } | null>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const turn = ++latest.current;
    const res = await getDealMaterialsAction(dealId).catch(() => null);
    if (turn !== latest.current) return;
    if (res?.ok) setState({ status: "ready", data: res.data });
    else setState((s) => (s.status === "ready" ? s : { status: "error" }));
  }, [dealId]);

  useEffect(() => {
    setState({ status: "loading" });
    void load();
  }, [load]);

  return (
    <section
      aria-labelledby={`materials-h-${dealId}`}
      className="flex flex-col gap-2"
      data-materials-panel
    >
      <div className="flex items-baseline justify-between gap-2">
        <h3 id={`materials-h-${dealId}`} className="text-[15px] font-semibold">
          Proof material
        </h3>
        <Link href="/materials" className="text-mute text-xs underline">
          Library
        </Link>
      </div>
      {state.status === "loading" && <GhostRows count={1} />}
      {state.status === "error" && (
        <div className="bg-soft flex items-center justify-between gap-2 rounded-2xl px-3 py-2 text-sm">
          <span>Proof material didn&apos;t load.</span>
          <AppButton variant="ghost" size="sm" onClick={() => void load()}>
            Try again
          </AppButton>
        </div>
      )}
      {state.status === "ready" &&
        (state.data.items.length === 0 ? (
          <p className="text-mute text-sm">
            No material fits this deal&apos;s sector and products yet.
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {state.data.items.map((m) => (
              <li key={m.id} className="bg-soft rounded-2xl px-3 py-2" data-deal-material={m.title}>
                <div className="flex items-center gap-2">
                  <FileText className="text-mute size-4 shrink-0" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{m.title}</p>
                    <p className="text-mute truncate text-xs">
                      {KIND_LABEL[m.kind]} · {m.fileType} · sent {m.sentCount}
                    </p>
                  </div>
                  {state.data.canSend && sending !== m.id && (
                    <AppButton
                      size="sm"
                      variant="tertiary"
                      aria-label={`Send ${m.title}`}
                      onClick={() => {
                        setSending(m.id);
                        setLink(null);
                      }}
                    >
                      Send
                    </AppButton>
                  )}
                </div>
                {sending === m.id && (
                  <SendForm
                    dealId={dealId}
                    item={m}
                    data={state.data}
                    onCancel={() => setSending(null)}
                    onSent={(url) => {
                      setSending(null);
                      if (url) setLink({ id: m.id, url });
                      void load();
                    }}
                  />
                )}
                {link?.id === m.id && <LinkBox url={link.url} />}
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
}

function LinkBox({ url }: { url: string }) {
  return (
    <div className="flex items-center gap-2 pt-2" data-material-link>
      <input
        readOnly
        value={url}
        aria-label="Link to send"
        onFocus={(e) => e.currentTarget.select()}
        className="bg-card border-line min-w-0 flex-1 rounded-full border px-3 py-1.5 text-xs"
      />
      <AppButton
        size="sm"
        variant="ghost"
        icon={Copy}
        onClick={() =>
          void navigator.clipboard
            .writeText(url)
            .then(() => notify.success("Link copied"))
            .catch(() => notify.error("Couldn't copy. Select the link instead."))
        }
      >
        Copy link
      </AppButton>
    </div>
  );
}

function SendForm({
  dealId,
  item,
  data,
  onCancel,
  onSent,
}: {
  dealId: string;
  item: MaterialRow;
  data: DealMaterials;
  onCancel: () => void;
  onSent: (link: string | null) => void;
}) {
  const router = useRouter();
  const [channel, setChannel] = useState<"EMAIL" | "SMS" | "LINK">(
    data.contacts.length ? "EMAIL" : "LINK",
  );
  const [contactId, setContactId] = useState(data.contacts[0]?.id ?? "");
  const first = (id: string) => data.contacts.find((c) => c.id === id)?.firstName ?? "";
  const [message, setMessage] = useState(() =>
    materialMessage(item.title, first(contactId), "EMAIL"),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, start] = useTransition();

  function send() {
    start(async () => {
      const res = await sendMaterialAction(item.id, dealId, { channel, contactId, message });
      if (!res.ok) {
        setErrors(res.error.fields ?? {});
        return void notify.error(res.error.message);
      }
      notify.success(
        channel === "LINK"
          ? "Link ready to copy"
          : `${item.title} sent ${channel === "EMAIL" ? "by email" : "by SMS"}`,
      );
      router.refresh();
      onSent(channel === "LINK" ? res.data.link : null);
    });
  }

  return (
    <form
      aria-label={`Send ${item.title}`}
      className="flex flex-col gap-2 pt-2"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      noValidate
    >
      <div role="radiogroup" aria-label="How to send it" className="flex flex-wrap gap-1.5">
        {(
          [
            ["EMAIL", "Email"],
            ["SMS", "SMS"],
            ["LINK", "Copy a link"],
          ] as const
        ).map(([value, label]) => (
          <label
            key={value}
            className={cn(
              "cursor-pointer rounded-full border-[1.5px] px-3 py-1 text-[13px]",
              channel === value ? "bg-ink text-shell border-ink" : "border-line hover:border-ink",
            )}
          >
            <input
              type="radio"
              name={`channel-${item.id}`}
              value={value}
              className="sr-only"
              checked={channel === value}
              onChange={() => {
                setChannel(value);
                setErrors({});
                if (value !== "LINK")
                  setMessage(materialMessage(item.title, first(contactId), value));
              }}
            />
            {label}
          </label>
        ))}
      </div>
      {channel !== "LINK" && (
        <>
          <label className="flex flex-col gap-1 text-[13px] font-semibold">
            To
            <select
              value={contactId}
              onChange={(e) => {
                setContactId(e.target.value);
                setErrors({});
                setMessage(materialMessage(item.title, first(e.target.value), channel));
              }}
              aria-invalid={!!errors.contactId}
              className={cn(
                "bg-card h-9 rounded-full border px-3 font-normal",
                errors.contactId ? "border-danger" : "border-line",
              )}
            >
              {data.contacts.length === 0 && <option value="">No contacts on this account</option>}
              {data.contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {channel === "EMAIL"
                    ? c.email
                      ? ` (${c.email})`
                      : " (no email)"
                    : c.phone
                      ? ` (${c.phone})`
                      : " (no phone)"}
                </option>
              ))}
            </select>
            {errors.contactId && (
              <span className="text-danger text-xs font-normal">{errors.contactId}</span>
            )}
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-semibold">
            Message
            <textarea
              rows={channel === "SMS" ? 3 : 5}
              maxLength={channel === "SMS" ? 480 : 2000}
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                setErrors({});
              }}
              aria-invalid={!!errors.message}
              className={cn(
                "bg-card w-full resize-y rounded-2xl border px-3 py-2 text-sm font-normal outline-none",
                errors.message ? "border-danger" : "border-line focus:border-ink",
              )}
            />
            <span
              className={cn("text-xs font-normal", errors.message ? "text-danger" : "text-mute")}
            >
              {errors.message ?? "{link} becomes the item's link."}
            </span>
          </label>
        </>
      )}
      <div className="flex justify-end gap-2">
        <AppButton type="button" size="sm" variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </AppButton>
        <AppButton type="submit" size="sm" loading={busy}>
          {channel === "LINK" ? "Get link" : "Send"}
        </AppButton>
      </div>
    </form>
  );
}

/**
 * The composer's Attach menu (E15-09): picks an active item and puts a fresh link to it in
 * the message. Each link is counted as a send.
 */
export function MaterialPicker({
  contactId,
  onInsert,
}: {
  contactId: string;
  onInsert: (link: string) => void;
}) {
  const [state, setState] = useState<Load<MaterialRow[]> | null>(null);
  const [busy, start] = useTransition();

  function open() {
    if (state) return setState(null);
    setState({ status: "loading" });
    void materialOptionsAction()
      .catch(() => null)
      .then((res) => setState(res?.ok ? { status: "ready", data: res.data } : { status: "error" }));
  }

  function pick(m: MaterialRow) {
    start(async () => {
      const res = await materialLinkForContactAction(m.id, contactId);
      if (!res.ok) return void notify.error(res.error.message);
      onInsert(res.data.link);
      setState(null);
    });
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div>
        <AppButton
          type="button"
          size="sm"
          variant="ghost"
          icon={Paperclip}
          aria-expanded={!!state}
          onClick={open}
        >
          Attach material
        </AppButton>
      </div>
      {state && (
        <div className="bg-soft/60 rounded-2xl p-2" data-material-picker>
          {state.status === "loading" && <GhostRows count={1} />}
          {state.status === "error" && (
            <p className="text-danger text-xs" role="alert">
              Material didn&apos;t load.
            </p>
          )}
          {state.status === "ready" &&
            (state.data.length === 0 ? (
              <p className="text-mute px-2 text-xs">No proof material yet.</p>
            ) : (
              <ul className="flex max-h-56 flex-col gap-1 overflow-y-auto">
                {state.data.map((m) => (
                  <li key={m.id}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => pick(m)}
                      className="hover:bg-card w-full rounded-xl px-2 py-1.5 text-left disabled:opacity-50"
                    >
                      <span className="block text-[13px] font-medium">{m.title}</span>
                      <span className="text-mute block text-xs">
                        {KIND_LABEL[m.kind]} · {m.fileType}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ))}
        </div>
      )}
    </div>
  );
}
