"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Download, Plus, Search } from "lucide-react";

import { CommitteeRole } from "@prisma/client";

import { notify } from "@/components/feedback/notify";
import { useVocabulary } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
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
import { useSectors } from "@/components/sectors/sectors-provider";
import { SectorOptions } from "@/components/sectors/sector-options";
import { sectorName } from "@/modules/sectors/service";
import type { SectorKey } from "@/modules/sectors/types";
import {
  ACCEPT,
  ALLOWED_LABEL,
  MAX_FILE_BYTES,
  checkFile,
  sizeLabel,
} from "@/modules/files/service";
import { setMaterialRetiredAction, updateMaterialAction } from "@/modules/materials/actions";
import { KIND_LABEL } from "@/modules/materials/service";
import type { MaterialRow, MaterialsView } from "@/modules/materials/types";

const FIELD =
  "bg-soft focus:bg-card focus:border-ink rounded-[18px] border-[1.5px] border-transparent px-4 text-[15px] font-normal outline-none";

function forLabel(
  m: Pick<MaterialRow, "sector" | "productNames" | "roles">,
  names: ReadonlyMap<SectorKey, string> = new Map(),
  roleLabels: Readonly<Record<CommitteeRole, string>> | null = null,
): string {
  const parts = [...m.productNames, m.sector ? sectorName(names, m.sector) : null].filter(Boolean);
  const deal = parts.length ? parts.join(" · ") : "Any deal";
  const roles = roleLabels && m.roles.length ? m.roles.map((r) => roleLabels[r]).join(", ") : null;
  return roles ? `${deal} · for ${roles}` : deal;
}

function ForLabel({ m }: { m: Pick<MaterialRow, "sector" | "productNames" | "roles"> }) {
  return <>{forLabel(m, useSectors().names, useVocabulary().labels.committeeRole)}</>;
}

const COLUMNS: Column<MaterialRow>[] = [
  {
    key: "title",
    header: "Material",
    cell: (m) => (
      <span className="min-w-0 leading-tight">
        <span data-material={m.title} className="block truncate">
          {m.title}
        </span>
        <span className="text-mute block truncate text-xs font-normal">
          <ForLabel m={m} />
        </span>
      </span>
    ),
  },
  {
    key: "kind",
    header: "Kind",
    lowPriority: true,
    cell: (m) => <Pill>{KIND_LABEL[m.kind]}</Pill>,
  },
  {
    key: "sent",
    header: "Sent",
    numeric: true,
    cell: (m) => <span data-sent-count>{m.sentCount}</span>,
  },
  {
    key: "status",
    header: "Status",
    lowPriority: true,
    cell: (m) => <Pill strong={!m.retired}>{m.retired ? "Retired" : "Offered"}</Pill>,
  },
];

/**
 * The proof material library (E15-09): case studies, datasheets and presentations reps send to
 * buyers. Marketing, managers and admins add and retire them; everyone finds and downloads.
 */
export function MaterialsLibrary({ view }: { view: MaterialsView | "error" }) {
  const router = useRouter();
  const params = useSearchParams();
  const [openId, setOpenId] = useOpenParam();
  const [query, setQuery] = useState("");
  const product = params.get("product");
  const { names } = useSectors();

  const rows = useMemo(() => {
    if (view === "error") return [];
    const q = query.trim().toLowerCase();
    return view.items.filter(
      (m) =>
        (!product || m.productCodes.includes(product)) &&
        (!q || `${m.title} ${forLabel(m, names)} ${KIND_LABEL[m.kind]}`.toLowerCase().includes(q)),
    );
  }, [view, query, product, names]);

  if (view === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="The material didn't load" onRetry={() => router.refresh()} />
      </section>
    );
  }
  const current = view.items.find((m) => m.id === openId) ?? null;
  const productName = product ? view.products.find((p) => p.code === product)?.name : null;

  return (
    <DockedSplit>
      <section className="bg-card rounded-card flex min-w-0 flex-1 flex-col gap-3 p-4 md:p-[26px]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-mute max-w-[60ch] text-sm">
            Case studies, datasheets and presentations to send to buyers. Reps find them on a deal,
            already matched to its sector and products.
          </p>
          {view.canEdit && (
            <AppButton variant="hero" icon={Plus} onClick={() => setOpenId("new")}>
              Add material
            </AppButton>
          )}
        </div>
        {product && (
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span>
              For <strong>{productName ?? product}</strong>
            </span>
            <AppButton size="sm" variant="ghost" onClick={() => router.replace("/materials")}>
              Show all
            </AppButton>
          </p>
        )}
        {view.items.length > 0 && (
          <label className="bg-soft focus-within:border-ink flex h-11 items-center gap-2 rounded-full border-[1.5px] border-transparent px-4">
            <Search className="text-mute size-4" aria-hidden />
            <span className="sr-only">Search material</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by title, product or sector"
              className="min-w-0 flex-1 bg-transparent text-sm outline-none"
            />
          </label>
        )}
        {view.items.length === 0 ? (
          <EmptyState
            title="No material yet"
            text={
              view.canEdit
                ? "Add a case study or datasheet, tie it to a sector and products, and reps will see it on matching deals."
                : "Marketing adds case studies and datasheets here for you to send to buyers."
            }
            actions={
              view.canEdit ? (
                <AppButton onClick={() => setOpenId("new")}>Add material</AppButton>
              ) : null
            }
          />
        ) : rows.length === 0 ? (
          <p className="text-mute py-4 text-center text-sm">
            {product ? "No material for this product yet." : "Nothing matches that search."}
          </p>
        ) : (
          <DataTable
            label="Proof material"
            rows={rows}
            columns={COLUMNS}
            getRowId={(m) => m.id}
            openId={openId}
            onRowClick={(m) => setOpenId(m.id)}
            compact={!!openId}
          />
        )}
      </section>
      <DockedDrawer
        open={!!openId}
        onClose={() => setOpenId(null)}
        title={openId === "new" ? "New material" : (current?.title ?? "Material")}
        subtitle={current ? `${KIND_LABEL[current.kind]} · ${current.fileType}` : undefined}
      >
        {openId === "new" && view.canEdit ? (
          <MaterialForm key="new" item={null} view={view} onDone={setOpenId} />
        ) : current ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <a
                href={`/materials/${current.id}/file`}
                download
                className="bg-soft hover:bg-line inline-flex h-9 items-center gap-2 rounded-full px-4 font-semibold"
              >
                <Download className="size-4" aria-hidden /> Download
              </a>
              <span className="text-mute">
                {sizeLabel(current.size)} · sent {current.sentCount}{" "}
                {current.sentCount === 1 ? "time" : "times"}
              </span>
            </div>
            {view.canEdit ? (
              <MaterialForm
                key={`${current.id}-${current.title}-${current.retired}`}
                item={current}
                view={view}
                onDone={setOpenId}
              />
            ) : (
              <p className="text-sm">
                For: <ForLabel m={current} />
              </p>
            )}
          </div>
        ) : (
          openId && (
            <EmptyState
              title="Material not available"
              text="It may have been removed."
              actions={null}
            />
          )
        )}
      </DockedDrawer>
    </DockedSplit>
  );
}

function MaterialForm({
  item,
  view,
  onDone,
}: {
  item: MaterialRow | null;
  view: MaterialsView;
  onDone: (id: string | null) => void;
}) {
  const router = useRouter();
  const [title, setTitle] = useState(item?.title ?? "");
  const [kind, setKind] = useState<string>(item?.kind ?? "CASE_STUDY");
  const [sector, setSector] = useState<string>(item?.sector ?? "");
  const [products, setProducts] = useState<string[]>(item?.productCodes ?? []);
  const [roles, setRoles] = useState<CommitteeRole[]>(item?.roles ?? []);
  const roleLabels = useVocabulary().labels.committeeRole;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, start] = useTransition();
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  async function create() {
    const file = fileInput.current?.files?.[0];
    const next: Record<string, string> = {};
    if (!title.trim()) next.title = "Give it a title buyers will understand.";
    if (!file) next.file = "Pick a file to upload.";
    else {
      const check = checkFile({ name: file.name, size: file.size, type: file.type });
      if (!check.ok) next.file = check.reason;
    }
    setErrors(next);
    if (Object.keys(next).length || !file) return;
    setUploading(true);
    const body = new FormData();
    body.set("title", title);
    body.set("kind", kind);
    body.set("sector", sector);
    body.set("productCodes", products.join(","));
    body.set("roles", roles.join(","));
    body.set("file", file);
    const res = await fetch("/materials/upload", { method: "POST", body }).catch(() => null);
    setUploading(false);
    const json = (await res?.json().catch(() => null)) as {
      data?: { id: string };
      error?: { message?: string; fields?: Record<string, string> };
    } | null;
    if (!res?.ok || !json?.data) {
      setErrors(
        json?.error?.fields ?? { file: json?.error?.message ?? "It didn't upload. Try again." },
      );
      return void notify.error(json?.error?.message ?? "It didn't upload. Try again.");
    }
    notify.success(`${title.trim()} added`);
    router.refresh();
    onDone(json.data.id);
  }

  function save() {
    if (!item) return void create();
    start(async () => {
      const res = await updateMaterialAction(item.id, {
        title,
        kind: kind as MaterialRow["kind"],
        sector,
        productCodes: products,
        roles,
      });
      if (!res.ok) {
        setErrors(res.error.fields ?? {});
        return void notify.error(res.error.message);
      }
      notify.success("Material saved");
      router.refresh();
    });
  }

  function retire() {
    if (!item) return;
    start(async () => {
      const res = await setMaterialRetiredAction(item.id, !item.retired);
      if (!res.ok) return void notify.error(res.error.message);
      notify.success(item.retired ? `${item.title} restored` : `${item.title} retired`);
      router.refresh();
    });
  }

  const label = "flex flex-col gap-1.5 pt-3 text-[13px] font-semibold";
  return (
    <form
      aria-label={item ? "Edit material" : "New material"}
      className="flex flex-col gap-1"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <PillField
        label="Title"
        value={title}
        maxLength={120}
        error={errors.title}
        onChange={(e) => {
          setTitle(e.target.value);
          setErrors({});
        }}
      />
      <label className={label}>
        <span className="pl-2">Kind</span>
        <select
          value={kind}
          onChange={(e) => setKind(e.target.value)}
          className={cn(FIELD, "h-[50px]")}
        >
          {Object.entries(KIND_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        <span className="pl-2">Sector (optional)</span>
        <select
          value={sector}
          onChange={(e) => setSector(e.target.value)}
          className={cn(FIELD, "h-[50px]")}
        >
          <option value="">Any sector</option>
          <SectorOptions current={sector || null} />
        </select>
      </label>
      <fieldset className="flex flex-col gap-1.5 pt-3">
        <legend
          className={cn(
            "pb-1.5 pl-2 text-[13px] font-semibold",
            errors.productCodes && "text-danger",
          )}
        >
          Products (optional)
        </legend>
        <div className="flex flex-wrap gap-1.5">
          {view.products.map((p) => {
            const on = products.includes(p.code);
            return (
              <label
                key={p.code}
                className={cn(
                  "cursor-pointer rounded-full border-[1.5px] px-3 py-1.5 text-[13px]",
                  on ? "bg-ink text-shell border-ink" : "border-line hover:border-ink",
                )}
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={on}
                  onChange={() =>
                    setProducts((ps) => (on ? ps.filter((c) => c !== p.code) : [...ps, p.code]))
                  }
                />
                {p.name}
              </label>
            );
          })}
        </div>
        <span className="text-mute pl-2 text-xs">
          Tied to a sector or products, it is offered only on matching deals.
        </span>
        {errors.productCodes && (
          <span className="text-danger pl-2 text-xs">{errors.productCodes}</span>
        )}
      </fieldset>
      <fieldset className="flex flex-col gap-1.5 pt-3">
        <legend
          className={cn("pb-1.5 pl-2 text-[13px] font-semibold", errors.roles && "text-danger")}
        >
          Written for (optional)
        </legend>
        <div className="flex flex-wrap gap-1.5">
          {Object.values(CommitteeRole).map((r) => {
            const on = roles.includes(r);
            return (
              <label
                key={r}
                className={cn(
                  "cursor-pointer rounded-full border-[1.5px] px-3 py-1.5 text-[13px]",
                  on ? "bg-ink text-shell border-ink" : "border-line hover:border-ink",
                )}
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={on}
                  onChange={() => setRoles((rs) => (on ? rs.filter((x) => x !== r) : [...rs, r]))}
                />
                {roleLabels[r]}
              </label>
            );
          })}
        </div>
        <span className="text-mute pl-2 text-xs">
          Suggested first to these people on a buying committee. Leave empty for anyone.
        </span>
        {errors.roles && <span className="text-danger pl-2 text-xs">{errors.roles}</span>}
      </fieldset>
      {!item && (
        <label className={label}>
          <span className={cn("pl-2", errors.file && "text-danger")}>File</span>
          <input
            ref={fileInput}
            type="file"
            accept={ACCEPT}
            onChange={() => setErrors({})}
            className="file:bg-ink file:text-shell text-sm file:mr-3 file:rounded-full file:border-0 file:px-4 file:py-2 file:font-semibold"
          />
          <span
            className={cn("pl-2 text-xs font-normal", errors.file ? "text-danger" : "text-mute")}
          >
            {errors.file ?? `${ALLOWED_LABEL}, up to ${sizeLabel(MAX_FILE_BYTES)}.`}
          </span>
        </label>
      )}
      {item && (
        <div className="pt-3">
          <AppButton type="button" size="sm" variant="tertiary" onClick={retire} disabled={busy}>
            {item.retired ? "Restore material" : "Retire material"}
          </AppButton>
          <p className="text-mute pt-1 text-xs">
            {item.retired
              ? "Retired: not offered on deals. Links already sent still open."
              : "Retired material is no longer offered; links already sent keep working."}
          </p>
        </div>
      )}
      <DrawerActions>
        <AppButton
          type="button"
          variant="secondary"
          onClick={() => onDone(null)}
          disabled={busy || uploading}
        >
          {item ? "Close" : "Cancel"}
        </AppButton>
        <AppButton type="submit" loading={busy || uploading}>
          {item ? "Save material" : "Add material"}
        </AppButton>
      </DrawerActions>
    </form>
  );
}
