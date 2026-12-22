"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Camera, FileText, Loader2, Upload } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { DockedDrawer, DrawerActions } from "@/components/shared/docked-drawer";
import { cn } from "@/lib/utils";
import { readImportAction, sendImportAction } from "@/modules/leadimport/actions";
import type { ImportPerson, ImportRead, PersonMatch } from "@/modules/leadimport/types";

const MATCH: Record<PersonMatch, [string, string]> = {
  NEW: ["New", "bg-signal text-signal-fg"],
  EXISTING_ACCOUNT: ["Existing account", "bg-soft"],
  EXISTING_LEAD: ["Already a lead", "bg-soft"],
  UNCLEAR: ["Needs a look", "bg-danger/10 text-danger"],
};

type Recent = { id: string; fileName: string; summary: string; when: string };

/**
 * Drop a file or take a photo; Brutus reads it; the person checks who was found and sends them to
 * Suggested. Anyone marked "Needs a look" starts unticked.
 */
export function ImportsPanel({
  accept,
  maxBytes,
  recent,
}: {
  accept: string;
  maxBytes: number;
  recent: Recent[] | "error";
}) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [reading, setReading] = useState<string | null>(null);
  const [read, setRead] = useState<ImportRead | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [sending, startSend] = useTransition();

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > maxBytes)
      return void notify.error(
        `That file is over ${Math.round(maxBytes / 1024 / 1024)} MB. Try a smaller one.`,
      );
    setReading(file.name);
    const form = new FormData();
    form.set("file", file);
    const res = await readImportAction(form);
    setReading(null);
    if (fileInput.current) fileInput.current.value = "";
    if (cameraInput.current) cameraInput.current.value = "";
    if (!res.ok) return void notify.error(res.error.message);
    setRead(res.data);
    setPicked(new Set(res.data.people.filter((p) => p.match !== "UNCLEAR").map((p) => p.key)));
    router.refresh();
  };

  const send = () =>
    startSend(async () => {
      if (!read) return;
      const res = await sendImportAction({ importId: read.importId, keys: [...picked] });
      if (!res.ok) return void notify.error(res.error.message);
      const { sent, skipped } = res.data;
      setRead(null);
      router.refresh();
      notify.success(
        `${sent} sent to Suggested` + (skipped ? `, ${skipped} already in the CRM` : ""),
        sent
          ? { action: { label: "Review", onClick: () => router.push("/leads?view=suggested") } }
          : undefined,
      );
    });

  const toggle = (key: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });

  return (
    <section className="bg-card rounded-card flex flex-col gap-5 p-4 md:p-[26px]">
      <div className="max-w-[70ch]">
        <h2 className="text-lg font-semibold">Import files and photos</h2>
        <p className="text-mute mt-1 text-sm">
          Brutus reads the file, finds the people and companies, and shows you who it found before
          anything is added. They then wait in Suggested.
        </p>
      </div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void readFile(e.dataTransfer.files[0]);
        }}
        className={cn(
          "flex flex-col items-center gap-2 rounded-3xl border-2 border-dashed px-6 py-10 text-center transition-colors",
          over ? "border-ink bg-soft" : "border-line",
        )}
      >
        {reading ? (
          <>
            <Loader2 className="size-7 animate-spin" />
            <p className="font-semibold">Brutus is reading {reading}</p>
            <p className="text-mute text-sm">Finding names, roles, companies and contact details</p>
          </>
        ) : (
          <>
            <Upload className="size-7" />
            <p className="font-semibold">Drop a file here or choose one</p>
            <p className="text-mute text-sm">
              CSV, PDF, or a photo (JPG, PNG, WebP) of business cards or a sign-in sheet. Up to{" "}
              {Math.round(maxBytes / 1024 / 1024)} MB.
            </p>
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              <AppButton variant="hero" icon={Upload} onClick={() => fileInput.current?.click()}>
                Choose file
              </AppButton>
              <AppButton
                variant="secondary"
                icon={Camera}
                onClick={() => cameraInput.current?.click()}
              >
                Take a photo
              </AppButton>
            </div>
          </>
        )}
        <input
          ref={fileInput}
          type="file"
          accept={accept}
          className="hidden"
          aria-label="Choose a file to import"
          onChange={(e) => void readFile(e.target.files?.[0])}
        />
        <input
          ref={cameraInput}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          aria-label="Take a photo to import"
          onChange={(e) => void readFile(e.target.files?.[0])}
        />
      </div>

      <div>
        <h3 className="text-mute mb-1 text-sm font-semibold">Recent imports</h3>
        {recent === "error" ? (
          <p className="text-sm">Recent imports didn&apos;t load. Reload to try again.</p>
        ) : recent.length === 0 ? (
          <p className="text-mute text-sm">Nothing imported yet.</p>
        ) : (
          <ul className="divide-line flex flex-col divide-y">
            {recent.map((r) => (
              <li key={r.id} className="flex items-center gap-3 py-3 text-sm">
                <FileText className="text-mute size-4 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{r.fileName}</span>
                  <span className="text-mute">{r.summary}</span>
                </span>
                <span className="text-mute shrink-0">{r.when}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <DockedDrawer
        open={!!read}
        onClose={() => setRead(null)}
        record={false}
        title={read ? `Check before adding` : ""}
        subtitle={
          read
            ? `${read.fileName} · ${read.people.length} ${read.people.length === 1 ? "person" : "people"} found`
            : undefined
        }
      >
        {read && (
          <div className="flex min-h-full flex-col gap-1">
            <ul className="divide-line flex flex-col divide-y">
              {read.people.map((p) => (
                <PersonRow
                  key={p.key}
                  p={p}
                  checked={picked.has(p.key)}
                  onToggle={() => toggle(p.key)}
                />
              ))}
            </ul>
            <DrawerActions>
              <AppButton variant="secondary" onClick={() => setRead(null)}>
                Cancel
              </AppButton>
              <AppButton loading={sending} disabled={sending || picked.size === 0} onClick={send}>
                Send {picked.size} to Suggested
              </AppButton>
            </DrawerActions>
          </div>
        )}
      </DockedDrawer>
    </section>
  );
}

function PersonRow({
  p,
  checked,
  onToggle,
}: {
  p: ImportPerson;
  checked: boolean;
  onToggle: () => void;
}) {
  const [label, tone] = MATCH[p.match];
  const who = p.name ?? "Name unclear";
  return (
    <li>
      <label className="flex cursor-pointer items-start gap-3 py-3">
        <input
          type="checkbox"
          checked={checked}
          onChange={onToggle}
          className="accent-ink mt-0.5 size-5 shrink-0"
          aria-label={`Include ${who}`}
        />
        <span className="min-w-0 flex-1 text-sm">
          <span className="block font-semibold">{who}</span>
          <span className="text-mute block">
            {[p.role, p.company ?? p.accountName].filter(Boolean).join(", ") || "No company read"}
          </span>
          <span className="block break-all">
            {[p.email, p.phone].filter(Boolean).join(" · ") || "No email or phone"}
          </span>
        </span>
        <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold", tone)}>
          {label}
        </span>
      </label>
    </li>
  );
}
