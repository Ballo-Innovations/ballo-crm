"use client";

import { useCallback, useEffect, useId, useRef, useState, useTransition } from "react";
import { Download, FileText, Paperclip, Pencil, Trash2 } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { GhostRows } from "@/components/shared/page-states";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { deleteFileAction, listFilesAction, renameFileAction } from "@/modules/files/actions";
import {
  ACCEPT,
  ALLOWED_LABEL,
  MAX_FILE_BYTES,
  checkFile,
  sizeLabel,
  type FileTarget,
} from "@/modules/files/service";
import type { FileRow, FilesView } from "@/modules/files/types";

type State = { status: "loading" } | { status: "error" } | { status: "ready"; data: FilesView };

/**
 * Files (E15-06), on the lead, deal and account drawers: upload by button or by dropping files
 * on the section, then rename, download or delete them. Downloads go through /files/{id},
 * which checks the user can open the record; there is never a public link.
 */
export function FilesPanel({ type, id }: FileTarget) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [uploading, setUploading] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(0);
  const headingId = useId();

  const load = useCallback(async () => {
    const turn = ++latest.current;
    const res = await listFilesAction({ type, id }).catch(() => null);
    if (turn !== latest.current) return;
    if (res?.ok) setState({ status: "ready", data: res.data });
    else setState((s) => (s.status === "ready" ? s : { status: "error" }));
  }, [type, id]);

  useEffect(() => {
    setState({ status: "loading" });
    void load();
  }, [load]);

  const canUpload = state.status === "ready" && state.data.canUpload;

  async function upload(files: File[]) {
    setRefused(null);
    const reasons: string[] = [];
    let added = 0;
    for (const file of files) {
      const check = checkFile({ name: file.name, size: file.size, type: file.type });
      if (!check.ok) {
        reasons.push(check.reason);
        continue;
      }
      setUploading(file.name);
      const body = new FormData();
      body.set("type", type);
      body.set("id", id);
      body.set("file", file);
      const res = await fetch("/files/upload", { method: "POST", body }).catch(() => null);
      if (res?.ok) {
        added += 1;
      } else {
        const json = (await res?.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        reasons.push(json?.error?.message ?? `${file.name} didn't upload. Try again.`);
      }
    }
    setUploading(null);
    if (added) notify.success(added === 1 ? "File added" : `${added} files added`);
    if (reasons.length) setRefused(reasons.join(" "));
    if (input.current) input.current.value = "";
    void load();
  }

  return (
    <section
      aria-labelledby={headingId}
      data-files-panel
      className={cn(
        "flex flex-col gap-2 rounded-2xl transition-colors",
        over && "bg-soft outline-ink outline-2 outline-dashed",
      )}
      onDragOver={(e) => {
        if (!canUpload || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        if (!canUpload) return;
        e.preventDefault();
        setOver(false);
        void upload([...e.dataTransfer.files]);
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 id={headingId} className="text-[15px] font-semibold">
          Files
        </h3>
        {canUpload && (
          <>
            <input
              ref={input}
              type="file"
              multiple
              accept={ACCEPT}
              className="sr-only"
              id={`${headingId}-input`}
              aria-label="Choose files to upload"
              onChange={(e) => void upload([...(e.target.files ?? [])])}
            />
            <AppButton
              size="sm"
              variant="tertiary"
              icon={Paperclip}
              loading={!!uploading}
              onClick={() => input.current?.click()}
            >
              Upload
            </AppButton>
          </>
        )}
      </div>
      {uploading && (
        <p className="text-mute text-xs" role="status">
          Uploading {uploading}…
        </p>
      )}
      {refused && (
        <p className="text-danger text-sm" role="alert" data-file-refused>
          {refused}
        </p>
      )}
      {state.status === "loading" && <GhostRows count={1} />}
      {state.status === "error" && (
        <div className="bg-soft flex items-center justify-between gap-2 rounded-2xl px-3 py-2 text-sm">
          <span>Files didn&apos;t load.</span>
          <AppButton variant="ghost" size="sm" onClick={() => void load()}>
            Try again
          </AppButton>
        </div>
      )}
      {state.status === "ready" &&
        (state.data.files.length === 0 ? (
          <p className="text-mute text-sm">
            {canUpload
              ? `No files yet. Upload or drop them here: ${ALLOWED_LABEL}, up to ${sizeLabel(MAX_FILE_BYTES)}.`
              : "No files yet."}
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {state.data.files.map((f) => (
              <FileItem key={f.id} file={f} onChanged={() => void load()} />
            ))}
          </ul>
        ))}
    </section>
  );
}

function FileItem({ file: f, onChanged }: { file: FileRow; onChanged: () => void }) {
  const fmt = useFormat();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(f.name);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, start] = useTransition();

  function rename() {
    start(async () => {
      const res = await renameFileAction(f.id, name);
      if (!res.ok) return void setError(res.error.fields?.name ?? res.error.message);
      notify.success("File renamed");
      setRenaming(false);
      onChanged();
    });
  }

  function remove() {
    start(async () => {
      const res = await deleteFileAction(f.id);
      setConfirming(false);
      if (!res.ok) return void notify.error(res.error.message);
      notify.success(`${f.name} deleted`);
      onChanged();
    });
  }

  return (
    <li className="bg-soft flex items-center gap-2 rounded-2xl px-3 py-2" data-file={f.name}>
      <FileText className="text-mute size-4 shrink-0" aria-hidden />
      {renaming ? (
        <form
          className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            rename();
          }}
        >
          <label className="sr-only" htmlFor={`rename-${f.id}`}>
            File name
          </label>
          <input
            id={`rename-${f.id}`}
            value={name}
            autoFocus
            maxLength={120}
            aria-invalid={!!error}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            className={cn(
              "bg-card min-w-0 flex-1 rounded-full border px-3 py-1 text-sm outline-none",
              error ? "border-danger" : "border-line focus:border-ink",
            )}
          />
          <AppButton type="submit" size="sm" loading={busy}>
            Save
          </AppButton>
          <AppButton
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setRenaming(false);
              setName(f.name);
              setError(null);
            }}
          >
            Cancel
          </AppButton>
          {error && <span className="text-danger w-full text-xs">{error}</span>}
        </form>
      ) : (
        <>
          <div className="min-w-0 flex-1">
            <a
              href={`/files/${f.id}`}
              download
              className="block truncate text-sm font-medium hover:underline"
            >
              {f.name}
            </a>
            <span className="text-mute block truncate text-xs">
              {sizeLabel(f.size)}
              {f.uploadedBy ? ` · ${f.uploadedBy}` : ""} · {fmt.date(f.createdAt)}
            </span>
          </div>
          <a
            href={`/files/${f.id}`}
            download
            aria-label={`Download ${f.name}`}
            className="text-mute hover:text-ink hover:bg-line grid size-8 place-items-center rounded-full"
          >
            <Download className="size-4" aria-hidden />
          </a>
          {f.canDelete && (
            <>
              <button
                type="button"
                aria-label={`Rename ${f.name}`}
                onClick={() => setRenaming(true)}
                className="text-mute hover:text-ink hover:bg-line grid size-8 place-items-center rounded-full"
              >
                <Pencil className="size-4" aria-hidden />
              </button>
              <button
                type="button"
                aria-label={`Delete ${f.name}`}
                onClick={() => setConfirming(true)}
                className="text-mute hover:text-danger hover:bg-line grid size-8 place-items-center rounded-full"
              >
                <Trash2 className="size-4" aria-hidden />
              </button>
            </>
          )}
        </>
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Delete ${f.name}?`}
        description="The file is removed for everyone. This can't be undone."
        actionLabel="Delete"
        busyLabel="Deleting"
        destructive
        busy={busy}
        onConfirm={remove}
      />
    </li>
  );
}
