"use client";

import { useWord } from "@/components/industry/industry-provider";

import Link from "next/link";

import { useRef, useState, useTransition } from "react";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { DataTable, type Column } from "@/components/shared/data-table";
import {
  DockedDrawer,
  DockedSplit,
  DrawerActions,
  useOpenParam,
} from "@/components/shared/docked-drawer";
import { EmptyState, ErrorState } from "@/components/shared/page-states";
import { PricingPanel } from "@/components/pricing/pricing-panel";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { createProductAction, updateProductAction } from "@/modules/cims/actions";
import type { ProductRow } from "@/modules/cims/types";

/** A list price in the organisation's currency, for a table cell. */
function Price({ minor }: { minor: number }) {
  return <>{useFormat().money(minor)}</>;
}

const COLUMNS: Column<ProductRow>[] = [
  {
    key: "name",
    header: "Product",
    cell: (p) => (
      <span className="min-w-0 leading-tight">
        <span data-product-name className="block truncate">
          {p.name}
        </span>
        <span className="text-mute block truncate font-mono text-xs font-normal">{p.code}</span>
      </span>
    ),
  },
  { key: "category", header: "Category", cell: (p) => <Pill>{p.category}</Pill> },
  {
    key: "price",
    header: "List price a year",
    numeric: true,
    cell: (p) => <Price minor={p.listPrice} />,
  },
];

/**
 * Products, Catalogue (first-run audit): the catalogue that services, recommendations, deals and
 * demos use. It came only from the seed before, so a fresh workspace had none. ADMIN only.
 */
export function ProductsTab({ products }: { products: ProductRow[] | "error" }) {
  const router = useRouter();
  const w = useWord();
  const one = w("product", { lower: true });
  const many = w("product", { plural: true, lower: true });
  const [openId, setOpenId] = useOpenParam();

  if (products === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title={`Couldn't load the ${many}`} onRetry={() => router.refresh()} />
      </section>
    );
  }
  const current = products.find((p) => p.code === openId) ?? null;
  const categories = [...new Set(products.map((p) => p.category))];

  return (
    <DockedSplit>
      <section className="bg-card rounded-card min-w-0 flex-1 p-4 md:p-[26px]">
        <div className="mb-4 flex items-center justify-between gap-3">
          <p className="text-mute text-sm">
            {products.length} {products.length === 1 ? one : many}
          </p>
          <AppButton variant="hero" icon={Plus} onClick={() => setOpenId("new")}>
            Add {one}
          </AppButton>
        </div>
        {products.length === 0 ? (
          <EmptyState
            title={`No ${many} yet`}
            text={`Add what you offer, with its list price. ${w("deal", { plural: true })} and recommendations use it.`}
            actions={null}
          />
        ) : (
          <DataTable
            label={w("product", { plural: true })}
            rows={products}
            columns={COLUMNS}
            getRowId={(p) => p.code}
            openId={openId}
            onRowClick={(p) => setOpenId(p.code)}
            compact={!!openId}
          />
        )}
      </section>
      <DockedDrawer
        open={!!openId}
        onClose={() => setOpenId(null)}
        title={openId === "new" ? `New ${one}` : (current?.name ?? w("product"))}
        subtitle={current ? `${current.code} · ${current.category}` : undefined}
      >
        {openId === "new" || current ? (
          <>
            <ProductForm
              key={current?.code ?? "new"}
              product={current}
              categories={categories}
              onDone={() => setOpenId(null)}
            />
            {current && (
              <Link
                href={`/products?open=${encodeURIComponent(current.code)}&edit=1`}
                className="bg-soft hover:bg-line flex items-center justify-between gap-2 rounded-2xl px-3 py-2.5 text-sm font-semibold"
              >
                Product sheet: what it is, who it is for, common questions
                <span aria-hidden>→</span>
              </Link>
            )}
            {current && <PricingPanel key={current.code} code={current.code} />}
          </>
        ) : (
          openId && (
            <EmptyState
              title={`${w("product")} not available`}
              text="It may have been removed."
              actions={null}
            />
          )
        )}
      </DockedDrawer>
    </DockedSplit>
  );
}

const FIX_TOAST = "product-form-errors";

function ProductForm({
  product,
  categories,
  onDone,
}: {
  product: ProductRow | null;
  categories: string[];
  onDone: () => void;
}) {
  const router = useRouter();
  const fmt = useFormat();
  const w = useWord();
  const form = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    start(async () => {
      const res = product
        ? await updateProductAction(product.code, input)
        : await createProductAction(input);
      if (res.ok) {
        notify.dismiss(FIX_TOAST);
        notify.success(`${w("product")} ${product ? "saved" : "added"}`);
        router.refresh();
        onDone();
        return;
      }
      setErrors(res.error.fields ?? {});
      if (res.error.fields) {
        notify.error("Fix the highlighted fields", { id: FIX_TOAST });
        const first = Object.keys(res.error.fields)[0];
        form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      } else {
        notify.error(res.error.message);
      }
    });
  }

  return (
    <form
      ref={form}
      aria-label={product ? "Edit product" : "New product"}
      onSubmit={submit}
      onChange={(e) => {
        const name = e.target instanceof HTMLInputElement ? e.target.name : "";
        if (name in errors) {
          setErrors(({ [name]: _gone, ...rest }) => rest);
          notify.dismiss(FIX_TOAST);
        }
      }}
      noValidate
      className="flex flex-col gap-1"
    >
      {product ? (
        <p className="text-mute text-sm">
          The code <span className="text-ink font-mono font-semibold">{product.code}</span> stays as
          it is: deals and services refer to it.
        </p>
      ) : (
        <PillField
          name="code"
          label="Code"
          help="Short and unique, like VOICE. It cannot change later."
          error={errors.code}
          autoFocus
        />
      )}
      <PillField name="name" label="Name" defaultValue={product?.name} error={errors.name} />
      <PillField
        name="category"
        label="Category"
        list="product-categories"
        defaultValue={product?.category}
        error={errors.category}
      />
      <datalist id="product-categories">
        {categories.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <PillField
        name="listPrice"
        label={`List price a year (${fmt.symbol})`}
        inputMode="decimal"
        defaultValue={product ? String(fmt.major(product.listPrice)) : undefined}
        error={errors.listPrice}
      />
      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={onDone} disabled={saving}>
          Cancel
        </AppButton>
        <AppButton type="submit" loading={saving}>
          {product ? "Save product" : "Add product"}
        </AppButton>
      </DrawerActions>
    </form>
  );
}
