"use client";

// The sales kit's forms (page review, 16 Dec 2026): a battlecard, an answer, discovery
// questions, a material and sending one. The same forms serve a deal's Sales kit tab and the
// Kit library; each calls its module's checked, validated, audited action.

import { useRef, useState, useTransition } from "react";
import { CommitteeRole, type SalesAssetKind } from "@prisma/client";
import { Check, Copy, FileText, Link2, Mail, MessageSquare, Send, Upload, User } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { useFeature, useVocabulary, useWord } from "@/components/industry/industry-provider";
import { StageName } from "@/components/pipeline/stage-settings";
import { SectorOptions } from "@/components/sectors/sector-options";
import { AppButton } from "@/components/shared/app-button";
import { cn } from "@/lib/utils";
import {
  createCompetitorAction,
  updateCompetitorAction,
} from "@/modules/competitors/actions";
import type { Battlecard } from "@/modules/competitors/types";
import { ACCEPT, ALLOWED_LABEL, MAX_FILE_BYTES, checkFile, sizeLabel } from "@/modules/files/service";
import { withArticle } from "@/modules/industry/service";
import { sendMaterialAction, updateMaterialAction } from "@/modules/materials/actions";
import { KIND_LABEL, materialMessage } from "@/modules/materials/service";
import type { MaterialRow } from "@/modules/materials/types";
import type { StageKey } from "@/modules/pipeline/types";
import {
  createObjectionAction,
  saveGuideAction,
  updateObjectionAction,
} from "@/modules/playbook/actions";
import type { GuideView, ObjectionView } from "@/modules/playbook/types";
import { answerGapAction, createBattlecardOnDealAction } from "@/modules/saleskit/actions";
import type { KitContact } from "@/modules/saleskit/types";
import type { SectorKey } from "@/modules/sectors/types";

import {
  KitArea,
  KitFormActions,
  KitInput,
  KitSelect,
  KitToggles,
  Seg,
  copyText,
} from "./kit-ui";

type Errors = Record<string, string | undefined>;
type Product = { code: string; name: string };

const lines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

/** A competitor's battlecard; written in a deal, the competitor is named on it at once. */
export function BattlecardForm({
  card,
  dealId,
  onSaved,
  onCancel,
}: {
  card: Battlecard | null;
  dealId?: string;
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const w = useWord();
  const [draft, setDraft] = useState({
    name: card?.name ?? "",
    positioning: card?.positioning ?? "",
    strengths: card?.strengths ?? "",
    weaknesses: card?.weaknesses ?? "",
    questions: card?.questions ?? "",
  });
  const [errors, setErrors] = useState<Errors>({});
  const [busy, start] = useTransition();
  const set = (k: keyof typeof draft) => (v: string) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined }));
  };

  function save() {
    if (!draft.name.trim()) return setErrors({ name: "Name the competitor." });
    start(async () => {
      const res = card
        ? await updateCompetitorAction(card.id, draft)
        : dealId
          ? await createBattlecardOnDealAction(dealId, draft)
          : await createCompetitorAction(draft);
      if (!res.ok) {
        setErrors(res.error.fields ?? {});
        return void notify.error(res.error.message);
      }
      notify.success(
        card
          ? "Battlecard saved"
          : dealId
            ? `${draft.name.trim()} added and named on this ${w("deal", { lower: true })}`
            : "Battlecard added",
      );
      onSaved(res.data.id);
    });
  }

  return (
    <form
      noValidate
      aria-label={card ? "Edit battlecard" : "New battlecard"}
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <KitInput
        label="Competitor"
        value={draft.name}
        onChange={set("name")}
        error={errors.name}
        max={80}
        autoFocus
        placeholder="Their trading name"
      />
      <KitArea
        label="How we win"
        value={draft.positioning}
        onChange={set("positioning")}
        error={errors.positioning}
        hint="Two or three sentences to say out loud."
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <KitArea
          label="They win on"
          value={draft.strengths}
          onChange={set("strengths")}
          error={errors.strengths}
          hint="One point per line."
        />
        <KitArea
          label="They lose on"
          value={draft.weaknesses}
          onChange={set("weaknesses")}
          error={errors.weaknesses}
          hint="One point per line."
        />
      </div>
      <KitArea
        label="Questions to ask the buyer"
        value={draft.questions}
        onChange={set("questions")}
        error={errors.questions}
        hint={`One per line. Shown in every ${w("deal", { lower: true })} where this competitor is named.`}
      />
      <KitFormActions>
        <AppButton variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </AppButton>
        <AppButton type="submit" icon={Check} loading={busy}>
          Save battlecard
        </AppButton>
      </KitFormActions>
    </form>
  );
}

/**
 * An objection and the approved answer. Written for a question someone asked (`gapId`), saving
 * it also marks the question as answered.
 */
export function AnswerForm({
  objection,
  preset,
  gapId,
  products,
  onSaved,
  onCancel,
}: {
  objection: ObjectionView | null;
  preset?: { text?: string; productCode?: string | null; sector?: SectorKey | null };
  gapId?: string;
  products: readonly Product[];
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const w = useWord();
  const [draft, setDraft] = useState({
    text: objection?.text ?? preset?.text ?? "",
    answer: objection?.answer ?? "",
    productCode: objection?.productCode ?? preset?.productCode ?? "",
    sector: objection?.sector ?? preset?.sector ?? "",
  });
  const [errors, setErrors] = useState<Errors>({});
  const [busy, start] = useTransition();
  const set = (k: keyof typeof draft) => (v: string) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined }));
  };
  // a product the list no longer offers stays pickable while it is the answer's
  const options =
    draft.productCode && !products.some((p) => p.code === draft.productCode)
      ? [
          ...products,
          { code: draft.productCode, name: objection?.productName ?? draft.productCode },
        ]
      : products;

  function save() {
    const next: Errors = {};
    if (!draft.text.trim()) next.text = "Write the objection as a buyer says it.";
    if (!draft.answer.trim()) next.answer = "Write the approved answer.";
    if (next.text || next.answer) return setErrors(next);
    start(async () => {
      const input = {
        text: draft.text,
        answer: draft.answer,
        productCode: draft.productCode || null,
        sector: draft.sector || null,
      };
      const res = objection
        ? await updateObjectionAction(objection.id, input)
        : gapId
          ? await answerGapAction({ gapId, objection: input })
          : await createObjectionAction(input);
      if (!res.ok) {
        const f = res.error.fields ?? {};
        // the joined write names the answer's fields under "objection."
        setErrors(
          Object.fromEntries(Object.entries(f).map(([k, v]) => [k.replace(/^objection\./, ""), v])),
        );
        return void notify.error(res.error.message);
      }
      notify.success(
        objection ? "Answer saved" : gapId ? "Answer added and the question closed" : "Answer added",
      );
      onSaved(res.data.id);
    });
  }

  return (
    <form
      noValidate
      aria-label={objection ? "Edit answer" : "New answer"}
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <KitArea
        label="What the buyer says"
        value={draft.text}
        onChange={set("text")}
        error={errors.text}
        rows={2}
        max={300}
        autoFocus={!draft.text}
        placeholder="Write it the way a buyer says it"
      />
      <KitArea
        label="Approved answer"
        value={draft.answer}
        onChange={set("answer")}
        error={errors.answer}
        rows={6}
        max={2000}
        autoFocus={!!draft.text}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <KitSelect
          label={w("product")}
          value={draft.productCode}
          onChange={set("productCode")}
          error={errors.productCode}
        >
          <option value="">Any {w("product", { lower: true })}</option>
          {options.map((p) => (
            <option key={p.code} value={p.code}>
              {p.name}
            </option>
          ))}
        </KitSelect>
        <KitSelect
          label={w("sector")}
          value={draft.sector}
          onChange={set("sector")}
          error={errors.sector}
        >
          <option value="">Any {w("sector", { lower: true })}</option>
          <SectorOptions current={draft.sector || null} />
        </KitSelect>
      </div>
      <p className="text-mute -mt-2 pl-2 text-xs">
        Leave both as Any to show it in every {w("deal", { lower: true })}.
      </p>
      <KitFormActions>
        <AppButton variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </AppButton>
        <AppButton type="submit" icon={Check} loading={busy}>
          Save answer
        </AppButton>
      </KitFormActions>
    </form>
  );
}

/**
 * The discovery questions for one product at one stage. Picking a pair that already has
 * questions loads them, so saving changes that list rather than replacing it unseen.
 */
export function GuideForm({
  guide,
  productCode,
  stageKey,
  products,
  stages,
  guides,
  onSaved,
  onCancel,
}: {
  guide: GuideView | null;
  productCode: string;
  stageKey: StageKey;
  /** The products to pick from; with one there is nothing to pick. */
  products: readonly Product[];
  stages: readonly { stage: StageKey; name: string }[];
  /** Saved guides, to load the questions of a pair that has some. */
  guides: readonly GuideView[];
  onSaved: (id: string | null) => void;
  onCancel: () => void;
}) {
  const w = useWord();
  const find = (p: string, s: string) =>
    guides.find((g) => g.productCode === p && g.stageKey === s) ?? null;
  const [pair, setPair] = useState({ productCode, stageKey });
  const existing = guide ?? find(pair.productCode, pair.stageKey);
  const [text, setText] = useState(existing ? existing.questions.join("\n") : "");
  const [errors, setErrors] = useState<Errors>({});
  const [busy, start] = useTransition();
  const count = lines(text).length;

  function pick(next: { productCode: string; stageKey: StageKey }) {
    setPair(next);
    setErrors({});
    const g = find(next.productCode, next.stageKey);
    setText(g ? g.questions.join("\n") : "");
  }

  function save() {
    if (!count) return setErrors({ questions: "Write at least one question." });
    if (count > 20) return setErrors({ questions: "Use up to 20 questions." });
    start(async () => {
      const res = await saveGuideAction({ ...pair, questions: lines(text) });
      if (!res.ok) {
        setErrors(res.error.fields ?? {});
        return void notify.error(res.error.message);
      }
      notify.success("Questions saved");
      onSaved(res.data?.id ?? null);
    });
  }

  return (
    <form
      noValidate
      aria-label={guide ? "Edit discovery questions" : "New discovery questions"}
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      {(products.length > 1 || stages.length > 1) && !guide && (
        <div className="grid gap-4 sm:grid-cols-2">
          {products.length > 1 && (
            <KitSelect
              label={w("product")}
              value={pair.productCode}
              error={errors.productCode}
              onChange={(v) => pick({ ...pair, productCode: v })}
            >
              {products.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name}
                </option>
              ))}
            </KitSelect>
          )}
          {stages.length > 1 && (
            <KitSelect
              label="Stage"
              value={pair.stageKey}
              error={errors.stageKey}
              onChange={(v) => pick({ ...pair, stageKey: v })}
            >
              {stages.map((s) => (
                <option key={s.stage} value={s.stage}>
                  {s.name}
                </option>
              ))}
            </KitSelect>
          )}
        </div>
      )}
      <KitArea
        label="Questions, one per line"
        value={text}
        onChange={(v) => {
          setText(v);
          setErrors({});
        }}
        error={errors.questions}
        rows={7}
        count={`${count} ${count === 1 ? "question" : "questions"} of 20`}
        autoFocus
        placeholder="What do you use today, and what does it cost?"
        hint={
          existing && !guide ? (
            <>
              These are the questions already asked at <StageName stage={pair.stageKey} />;
              saving changes them.
            </>
          ) : undefined
        }
      />
      <KitFormActions>
        <AppButton variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </AppButton>
        <AppButton type="submit" icon={Check} loading={busy}>
          Save questions
        </AppButton>
      </KitFormActions>
    </form>
  );
}

const KINDS = Object.keys(KIND_LABEL) as SalesAssetKind[];

/** Upload a material, or change what an uploaded one is for. */
export function MaterialForm({
  item,
  preset,
  products,
  onSaved,
  onCancel,
}: {
  item: MaterialRow | null;
  preset?: { productCodes?: string[]; sector?: SectorKey | null };
  products: readonly Product[];
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const w = useWord();
  const roleLabels = useVocabulary().labels.committeeRole;
  const committeeOn = useFeature("buyingCommittee");
  const [draft, setDraft] = useState({
    title: item?.title ?? "",
    kind: item?.kind ?? ("CASE_STUDY" as SalesAssetKind),
    sector: item?.sector ?? preset?.sector ?? "",
    productCodes: item?.productCodes ?? preset?.productCodes ?? [],
    roles: item?.roles ?? ([] as CommitteeRole[]),
  });
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, start] = useTransition();
  const [uploading, setUploading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // the material's own products stay pickable even when this list does not offer them
  const productOptions = [
    ...products,
    ...(item
      ? item.productCodes
          .map((code, i) => ({ code, name: item.productNames[i] ?? code }))
          .filter((p) => !products.some((x) => x.code === p.code))
      : []),
  ];

  function choose(f: File | null) {
    setErrors((e) => ({ ...e, file: undefined }));
    if (!f) return setFile(null);
    const check = checkFile({ name: f.name, size: f.size, type: f.type });
    if (!check.ok) {
      setFile(null);
      if (input.current) input.current.value = "";
      return setErrors((e) => ({ ...e, file: check.reason }));
    }
    setFile(f);
  }

  async function upload() {
    const next: Errors = {};
    if (!draft.title.trim()) next.title = "Give it a title buyers will understand.";
    if (!file) next.file = "Pick a file to upload.";
    if (next.title || next.file || !file) return setErrors(next);
    setUploading(true);
    const body = new FormData();
    body.set("title", draft.title);
    body.set("kind", draft.kind);
    body.set("sector", draft.sector);
    body.set("productCodes", draft.productCodes.join(","));
    body.set("roles", draft.roles.join(","));
    body.set("file", file);
    const res = await fetch("/materials/upload", { method: "POST", body }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as {
      data?: { id: string };
      error?: { message?: string; fields?: Record<string, string> };
    } | null;
    setUploading(false);
    if (!res?.ok || !json?.data) {
      const message = json?.error?.message ?? "It didn't upload. Try again.";
      setErrors(json?.error?.fields ?? { file: message });
      return void notify.error(message);
    }
    notify.success(`${draft.title.trim()} added`);
    onSaved(json.data.id);
  }

  function save() {
    if (!item) return void upload();
    if (!draft.title.trim()) return setErrors({ title: "Give it a title buyers will understand." });
    start(async () => {
      const res = await updateMaterialAction(item.id, {
        title: draft.title,
        kind: draft.kind,
        sector: draft.sector,
        productCodes: draft.productCodes,
        roles: draft.roles,
      });
      if (!res.ok) {
        setErrors(res.error.fields ?? {});
        return void notify.error(res.error.message);
      }
      notify.success("Material saved");
      onSaved(item.id);
    });
  }

  return (
    <form
      noValidate
      aria-label={item ? "Edit material" : "Add material"}
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <KitInput
        label="Title"
        value={draft.title}
        onChange={(v) => {
          setDraft((d) => ({ ...d, title: v }));
          setErrors((e) => ({ ...e, title: undefined }));
        }}
        error={errors.title}
        max={120}
        autoFocus
        placeholder="What a buyer would call it"
      />
      <KitToggles
        label="Kind"
        options={KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))}
        value={[draft.kind]}
        onChange={(v) => setDraft((d) => ({ ...d, kind: (v[0] as SalesAssetKind) ?? d.kind }))}
        error={errors.kind}
      />
      <KitSelect
        label={`${w("sector")} it is written for`}
        value={draft.sector}
        onChange={(v) => setDraft((d) => ({ ...d, sector: v }))}
        error={errors.sector}
      >
        <option value="">Any {w("sector", { lower: true })}</option>
        <SectorOptions current={draft.sector || null} />
      </KitSelect>
      {productOptions.length > 0 && (
        <KitToggles
          multi
          label={w("product", { plural: true })}
          options={productOptions.map((p) => ({ value: p.code, label: p.name }))}
          value={draft.productCodes}
          onChange={(v) => setDraft((d) => ({ ...d, productCodes: v }))}
          error={errors.productCodes}
          hint={`Tied to ${withArticle(w("sector", { lower: true }))} or ${w("product", { plural: true, lower: true })}, it is offered only where they match.`}
        />
      )}
      {committeeOn && (
        <KitToggles
          multi
          label="Written for"
          options={Object.values(CommitteeRole).map((r) => ({ value: r, label: roleLabels[r] }))}
          value={draft.roles}
          onChange={(v) => setDraft((d) => ({ ...d, roles: v as CommitteeRole[] }))}
          error={errors.roles}
          hint="Suggested first to these people on a buying committee. Leave empty for anyone."
        />
      )}
      {item ? (
        <div className="flex flex-col gap-1.5">
          <span className="pl-2 text-[13px] font-semibold">File</span>
          <div className="bg-soft flex items-center gap-2.5 rounded-2xl px-4 py-3 text-sm">
            <FileText aria-hidden className="size-4 shrink-0" />
            {item.fileType}, {sizeLabel(item.size)}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="kit-material-file"
            className={cn("pl-2 text-[13px] font-semibold", errors.file && "text-danger")}
          >
            File
          </label>
          {file ? (
            <div className="bg-soft flex items-center gap-2.5 rounded-2xl py-2 pr-2 pl-4 text-sm">
              <FileText aria-hidden className="size-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">
                <b className="font-semibold">{file.name}</b> · {sizeLabel(file.size)}
              </span>
              <AppButton
                size="sm"
                variant="ghost"
                onClick={() => {
                  choose(null);
                  if (input.current) input.current.value = "";
                }}
              >
                Remove
              </AppButton>
            </div>
          ) : (
            <span
              className={cn(
                "border-line text-mute focus-within:border-ink hover:border-ink hover:text-ink relative flex h-[72px] items-center justify-center gap-2 rounded-2xl border-[1.5px] border-dashed text-sm transition-colors",
                errors.file && "border-danger",
              )}
            >
              <Upload aria-hidden className="size-4" />
              <span>
                <b className="text-ink font-semibold">Choose a file</b> or drop it here
              </span>
              <input
                id="kit-material-file"
                ref={input}
                type="file"
                accept={ACCEPT}
                aria-invalid={errors.file ? true : undefined}
                aria-describedby="kit-material-file-note"
                onChange={(e) => choose(e.target.files?.[0] ?? null)}
                className="absolute inset-0 cursor-pointer opacity-0"
              />
            </span>
          )}
          <span
            id="kit-material-file-note"
            className={cn("pl-2 text-xs", errors.file ? "text-danger" : "text-mute")}
          >
            {errors.file ?? `${ALLOWED_LABEL}, up to ${sizeLabel(MAX_FILE_BYTES)}.`}
          </span>
        </div>
      )}
      <KitFormActions>
        <AppButton variant="secondary" onClick={onCancel} disabled={busy || uploading}>
          Cancel
        </AppButton>
        <AppButton type="submit" icon={item ? Check : Upload} loading={busy || uploading}>
          {item ? "Save" : "Upload"}
        </AppButton>
      </KitFormActions>
    </form>
  );
}

type Channel = "EMAIL" | "SMS" | "LINK";

/**
 * Sends a material to someone on the deal as a tracked link: by email, by SMS, or as a link to
 * paste anywhere. Each send is logged on the deal and counted on the material.
 */
export function SendMaterialForm({
  material,
  dealId,
  contacts,
  onSent,
  onCancel,
}: {
  material: MaterialRow;
  dealId: string;
  contacts: readonly KitContact[];
  onSent: () => void;
  onCancel: () => void;
}) {
  const w = useWord();
  const roleLabels = useVocabulary().labels.committeeRole;
  const [channel, setChannel] = useState<Channel>(contacts.length ? "EMAIL" : "LINK");
  const [contactId, setContactId] = useState(contacts[0]?.id ?? "");
  const contact = contacts.find((c) => c.id === contactId) ?? null;
  const [message, setMessage] = useState(() =>
    materialMessage(material.title, contacts[0]?.firstName ?? "", "EMAIL"),
  );
  const [errors, setErrors] = useState<Errors>({});
  const [link, setLink] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const deal = w("deal", { lower: true });

  function pickChannel(next: Channel) {
    setChannel(next);
    setErrors({});
    if (next !== "LINK") setMessage(materialMessage(material.title, contact?.firstName ?? "", next));
  }

  function send() {
    if (channel !== "LINK") {
      if (!contact) return setErrors({ contactId: "Pick who gets it." });
      if (channel === "EMAIL" && !contact.email) {
        return setErrors({
          contactId: `${contact.firstName || contact.name} has no email address. Pick someone else or send an SMS.`,
        });
      }
      if (channel === "SMS" && !contact.phone) {
        return setErrors({
          contactId: `${contact.firstName || contact.name} has no phone number. Pick someone else or send an email.`,
        });
      }
    }
    start(async () => {
      const res = await sendMaterialAction(material.id, dealId, {
        channel,
        contactId: channel === "LINK" ? "" : contactId,
        message: channel === "LINK" ? "" : message,
      });
      if (!res.ok) {
        setErrors(res.error.fields ?? {});
        return void notify.error(res.error.message);
      }
      if (channel === "LINK") {
        setLink(res.data.link);
        copyText(res.data.link, `Link copied. It is logged on this ${deal}.`);
        return;
      }
      notify.success(`${material.title} sent ${channel === "EMAIL" ? "by email" : "by SMS"}`);
      onSent();
    });
  }

  if (link) {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <span className="pl-2 text-[13px] font-semibold">Link</span>
          <div className="bg-soft flex items-center gap-2 rounded-2xl py-2 pr-2 pl-4">
            <Link2 aria-hidden className="size-4 shrink-0" />
            <input
              readOnly
              value={link}
              aria-label="Link to send"
              onFocus={(e) => e.currentTarget.select()}
              className="min-w-0 flex-1 bg-transparent text-sm tabular-nums outline-none"
            />
            <AppButton size="sm" variant="ghost" icon={Copy} onClick={() => copyText(link, "Link copied")}>
              Copy
            </AppButton>
          </div>
          <span className="text-mute pl-2 text-xs">
            Paste it into WhatsApp or any message. It is logged on this {deal}.
          </span>
        </div>
        <KitFormActions>
          <AppButton icon={Check} onClick={onSent}>
            Done
          </AppButton>
        </KitFormActions>
      </div>
    );
  }

  const to = contact
    ? channel === "EMAIL"
      ? [contact.name, contact.email].filter(Boolean).join(", ")
      : channel === "SMS"
        ? [contact.name, contact.phone].filter(Boolean).join(", ")
        : null
    : null;

  return (
    <form
      noValidate
      aria-label={`Send ${material.title}`}
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <div className="flex flex-col gap-1.5">
        <span className="pl-2 text-[13px] font-semibold">How</span>
        <Seg<Channel>
          label="How to send it"
          value={channel}
          onChange={pickChannel}
          options={[
            {
              value: "EMAIL",
              label: (
                <>
                  <Mail aria-hidden className="size-4" />
                  Email
                </>
              ),
            },
            {
              value: "SMS",
              label: (
                <>
                  <MessageSquare aria-hidden className="size-4" />
                  SMS
                </>
              ),
            },
            {
              value: "LINK",
              label: (
                <>
                  <Link2 aria-hidden className="size-4" />
                  Copy a link
                </>
              ),
            },
          ]}
        />
      </div>
      {channel === "LINK" ? (
        <p className="text-mute pl-2 text-sm">
          Makes a link to paste into WhatsApp or any message. It is logged on this {deal}{" "}
          when you copy it, and you see when it is opened.
        </p>
      ) : contacts.length === 0 ? (
        <p className="text-mute pl-2 text-sm">
          No one to send it to yet: add a contact to this {w("account", { lower: true })}, or
          copy a link instead.
        </p>
      ) : (
        <>
          <KitSelect
            label="To"
            value={contactId}
            error={errors.contactId}
            onChange={(v) => {
              setContactId(v);
              setErrors({});
              const next = contacts.find((c) => c.id === v);
              setMessage(materialMessage(material.title, next?.firstName ?? "", channel));
            }}
          >
            {contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.role ? `, ${roleLabels[c.role].toLowerCase()}` : ""}
              </option>
            ))}
          </KitSelect>
          <KitArea
            label="Message"
            value={message}
            onChange={(v) => {
              setMessage(v);
              setErrors((e) => ({ ...e, message: undefined }));
            }}
            error={errors.message}
            rows={channel === "SMS" ? 3 : 6}
            max={channel === "SMS" ? 480 : 2000}
            hint="{link} becomes the material's link."
          />
        </>
      )}
      <div className="border-line mt-2 flex flex-wrap items-center gap-2.5 border-t pt-4">
        {to && (
          <span className="text-mute flex min-w-0 flex-[1_1_200px] items-center gap-1.5 text-[13px]">
            <User aria-hidden className="size-4 shrink-0" />
            <span className="truncate">{to}</span>
          </span>
        )}
        <span className="flex flex-1 justify-end gap-2.5">
          <AppButton variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </AppButton>
          <AppButton
            type="submit"
            icon={channel === "LINK" ? Copy : Send}
            loading={busy}
            disabled={channel !== "LINK" && contacts.length === 0}
          >
            {channel === "EMAIL" ? "Send email" : channel === "SMS" ? "Send SMS" : "Copy link"}
          </AppButton>
        </span>
      </div>
    </form>
  );
}
