"use client";

import { useRef, useState, useTransition } from "react";
import { Plus, Sparkles } from "lucide-react";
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
import { StageName, useStageConfig } from "@/components/pipeline/stage-settings";
import {
  addCampaignTemplatesAction,
  addStarterTemplatesAction,
  createTemplateAction,
  decideTemplateAction,
  refreshWhatsAppStatusesAction,
  sendTestEmailAction,
  submitWhatsAppTemplateAction,
  deleteTemplateAction,
  setTemplateActiveAction,
  updateTemplateAction,
} from "@/modules/templates/actions";
import { draftMessageAction } from "@/modules/campaigns/actions";
import { CAMPAIGN_PLAYS } from "@/modules/campaigns/service";
import { MERGE_FIELDS, fieldToken, smsSizeLabel } from "@/modules/templates/service";
import {
  BODY_MAX,
  CHANNEL_LABEL,
  SMS_BODY_MAX,
  TEMPLATE_CHANNELS,
  type DesignBlock,
  type TemplateRow,
  type WaButton,
} from "@/modules/templates/types";

import {
  designToText,
  EmailDesigner,
  EmailPreview,
  STARTER_DESIGN,
  TemplatePreview,
  WhatsAppParts,
  WhatsAppPreview,
} from "./template-extras";

const COLUMNS: Column<TemplateRow>[] = [
  {
    key: "name",
    header: "Template",
    cell: (t) => (
      <span className="min-w-0 leading-tight">
        <span data-template-name className="block truncate">
          {t.name}
        </span>
        <span className="text-mute block truncate text-xs font-normal">{t.body}</span>
      </span>
    ),
  },
  { key: "channel", header: "Channel", cell: (t) => <Pill>{CHANNEL_LABEL[t.channel]}</Pill> },
  {
    key: "stage",
    header: "Stage",
    lowPriority: true,
    cell: (t) => (t.stageKey ? <StageName stage={t.stageKey} /> : "Any stage"),
  },
  {
    key: "status",
    header: "Status",
    cell: (t) =>
      t.approval === "PENDING" ? (
        <Pill strong>Waiting for approval</Pill>
      ) : t.approval === "REJECTED" ? (
        <Pill>Not approved</Pill>
      ) : t.active ? (
        <Pill strong>On</Pill>
      ) : (
        <Pill>Off</Pill>
      ),
  },
  {
    key: "meta",
    header: "Meta",
    lowPriority: true,
    cell: (t) => (t.channel === "WHATSAPP" ? <Pill>{WA_STATUS_LABEL[t.waStatus]}</Pill> : ""),
  },
  {
    key: "results",
    header: "Replies",
    lowPriority: true,
    cell: (t) =>
      t.stats && t.stats.sent
        ? `${Math.round((t.stats.replied / t.stats.sent) * 100)}% of ${t.stats.sent}`
        : "-",
  },
];

const WA_STATUS_LABEL: Record<TemplateRow["waStatus"], string> = {
  NOT_SUBMITTED: "Not sent to Meta",
  PENDING: "Meta reviewing",
  APPROVED: "Meta approved",
  REJECTED: "Meta rejected",
};

/**
 * Message templates (E14-04): managers and admins write the messages reps reuse, with merge
 * fields that are filled in from the record when a rep inserts one. Shown in Settings for
 * admins and on /templates for managers.
 */
export function TemplatesManager({
  templates,
  canManage = true,
  canApprove = false,
}: {
  templates: TemplateRow[] | "error";
  canManage?: boolean;
  canApprove?: boolean;
}) {
  const router = useRouter();
  const [openId, setOpenId] = useOpenParam();
  const [adding, startAdding] = useTransition();

  if (templates === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't load the templates" onRetry={() => router.refresh()} />
      </section>
    );
  }
  const current = templates.find((t) => t.id === openId) ?? null;

  function addCampaign() {
    startAdding(async () => {
      const res = await addCampaignTemplatesAction();
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      notify.success(
        res.data === 0
          ? "The campaign templates are already here"
          : `${res.data} campaign templates added`,
      );
      router.refresh();
    });
  }

  function refreshMeta() {
    startAdding(async () => {
      const res = await refreshWhatsAppStatusesAction();
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      notify.success(res.data.message);
      router.refresh();
    });
  }

  function addStarters() {
    startAdding(async () => {
      const res = await addStarterTemplatesAction();
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      notify.success(
        res.data === 0
          ? "The starter templates are already here"
          : `${res.data} starter templates added`,
      );
      router.refresh();
    });
  }

  return (
    <DockedSplit>
      <section className="bg-card rounded-card min-w-0 flex-1 p-4 md:p-[26px]">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-mute text-sm">
            {templates.length} {templates.length === 1 ? "template" : "templates"}. Reps pick one
            with Insert template when they write a message.
          </p>
          {canManage && (
            <div className="flex flex-wrap gap-2">
              {templates.some((t) => t.channel === "WHATSAPP" && t.waStatus === "PENDING") && (
                <AppButton variant="secondary" onClick={refreshMeta} loading={adding}>
                  Check Meta reviews
                </AppButton>
              )}
              {templates.length > 0 && (
                <AppButton variant="secondary" onClick={addCampaign} loading={adding}>
                  Add campaign templates
                </AppButton>
              )}
              <AppButton variant="hero" icon={Plus} onClick={() => setOpenId("new")}>
                New template
              </AppButton>
            </div>
          )}
        </div>
        {templates.length === 0 ? (
          <EmptyState
            title="No templates yet"
            text={
              canManage
                ? "Write a message once and reuse it. Add the campaign templates (renewals, follow-ups, upsell and more, on every channel), the nine starters, or write your own."
                : "A manager or marketing has not written any templates yet."
            }
            actions={
              canManage ? (
                <>
                  <AppButton onClick={addCampaign} loading={adding}>
                    Add campaign templates
                  </AppButton>
                  <AppButton variant="secondary" onClick={addStarters} loading={adding}>
                    Add starter templates
                  </AppButton>
                  <AppButton variant="secondary" onClick={() => setOpenId("new")}>
                    Write my own
                  </AppButton>
                </>
              ) : null
            }
          />
        ) : (
          <DataTable
            label="Templates"
            rows={templates}
            columns={COLUMNS}
            getRowId={(t) => t.id}
            openId={openId}
            onRowClick={(t) => setOpenId(t.id)}
            compact={!!openId}
          />
        )}
      </section>
      <DockedDrawer
        open={!!openId}
        onClose={() => setOpenId(null)}
        title={openId === "new" ? "New template" : (current?.name ?? "Template")}
        subtitle={
          current
            ? `${CHANNEL_LABEL[current.channel]} · ${current.active ? "On" : "Switched off"}`
            : undefined
        }
      >
        {current && !canManage ? (
          <TemplatePreview template={current} />
        ) : (openId === "new" && canManage) || current ? (
          <TemplateForm
            key={current ? `${current.id}-${current.updatedAt}` : "new"}
            template={current}
            canApprove={canApprove}
            onDone={() => setOpenId(null)}
          />
        ) : (
          openId && (
            <EmptyState
              title="Template not available"
              text="It may have been deleted."
              actions={null}
            />
          )
        )}
      </DockedDrawer>
    </DockedSplit>
  );
}

const FIX_TOAST = "template-form-errors";
const FIELD =
  "bg-soft focus:bg-card focus:border-ink rounded-[18px] border-[1.5px] border-transparent px-4 text-[15px] font-normal outline-none";

function TemplateForm({
  template,
  canApprove,
  onDone,
}: {
  template: TemplateRow | null;
  canApprove: boolean;
  onDone: () => void;
}) {
  const router = useRouter();
  const stages = useStageConfig();
  const form = useRef<HTMLFormElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [channel, setChannel] = useState<string>(template?.channel ?? "SMS");
  const [body, setBody] = useState(template?.body ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const [saving, start] = useTransition();
  const [working, startWork] = useTransition();
  const isSms = channel === "SMS";
  const [subject, setSubject] = useState(template?.subject ?? "");
  const [design, setDesign] = useState<DesignBlock[] | null>(template?.design ?? null);
  const [waHeader, setWaHeader] = useState(template?.waHeader ?? "");
  const [waFooter, setWaFooter] = useState(template?.waFooter ?? "");
  const [waButtons, setWaButtons] = useState<WaButton[]>(template?.waButtons ?? []);
  const [waCategory, setWaCategory] = useState(template?.waCategory ?? "");
  const [purpose, setPurpose] = useState(template?.purpose ?? "");
  const [language, setLanguage] = useState(template?.language ?? "en");
  const [drafting, setDrafting] = useState(false);
  const designing = channel === "EMAIL" && design !== null;
  const shownBody = designing ? designToText(design) : body;

  async function writeWithBrutus() {
    setDrafting(true);
    const ch = channel === "EMAIL" ? "email" : channel === "WHATSAPP" ? "whatsapp" : "sms";
    const r = await draftMessageAction({
      playKey: purpose || null,
      channel: ch,
      language,
      goal: form.current?.querySelector<HTMLInputElement>('[name="name"]')?.value ?? "",
    });
    setDrafting(false);
    if (!r.ok) {
      notify.error(r.error.message);
      return;
    }
    if (r.data.subject) setSubject(r.data.subject);
    setDesign(null);
    setBody(r.data.body);
    notify.success(
      r.data.ai
        ? "Brutus wrote a draft: read it before saving"
        : "Brutus is not available: here is the standard message",
    );
  }

  function metaAction(kind: "submit" | "test" | "approve" | "reject") {
    if (!template) return;
    startWork(async () => {
      if (kind === "submit") {
        const r = await submitWhatsAppTemplateAction(template.id);
        if (!r.ok) {
          notify.error(r.error.message);
          return;
        }
        if (r.data.status === "PENDING") notify.success(r.data.message);
        else notify.error(r.data.message);
      } else if (kind === "test") {
        const r = await sendTestEmailAction(template.id);
        if (!r.ok) {
          notify.error(r.error.message);
          return;
        }
        notify.success(`Test sent to ${r.data.to}`);
      } else {
        const r = await decideTemplateAction(template.id, kind === "approve");
        if (!r.ok) {
          notify.error(r.error.message);
          return;
        }
        notify.success(kind === "approve" ? "Template approved" : "Template sent back");
      }
      router.refresh();
    });
  }

  function clear(name: string) {
    if (!(name in errors)) return;
    setErrors((cur) => Object.fromEntries(Object.entries(cur).filter(([k]) => k !== name)));
    notify.dismiss(FIX_TOAST);
  }

  /** Puts a field where the cursor is in the message, or at its end. */
  function insert(token: string) {
    const el = bodyRef.current;
    const at = el ? el.selectionStart : body.length;
    const end = el ? el.selectionEnd : body.length;
    const next = body.slice(0, at) + token + body.slice(end);
    setBody(next);
    clear("body");
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + token.length, at + token.length);
    });
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    start(async () => {
      const res = template
        ? await updateTemplateAction(template.id, input)
        : await createTemplateAction(input);
      if (res.ok) {
        notify.dismiss(FIX_TOAST);
        notify.success(template ? "Template saved" : "Template added");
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

  function toggle() {
    if (!template) return;
    startWork(async () => {
      const res = await setTemplateActiveAction(template.id, !template.active);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      notify.success(res.data ? "Template switched on" : "Template switched off");
      router.refresh();
    });
  }

  function remove() {
    if (!template) return;
    startWork(async () => {
      const res = await deleteTemplateAction(template.id);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      setConfirming(false);
      notify.success("Template deleted");
      router.refresh();
      onDone();
    });
  }

  return (
    <form
      ref={form}
      aria-label={template ? "Edit template" : "New template"}
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-1"
    >
      <PillField
        name="name"
        label="Name"
        maxLength={80}
        defaultValue={template?.name}
        error={errors.name}
        onChange={() => clear("name")}
        autoFocus={!template}
      />
      <label className="flex flex-col gap-1.5 pt-3 text-[13px] font-semibold">
        <span className={cn("pl-2", errors.channel && "text-danger")}>Channel</span>
        <select
          name="channel"
          value={channel}
          onChange={(e) => {
            setChannel(e.target.value);
            clear("channel");
            clear("subject");
            clear("body");
          }}
          className={cn(FIELD, "h-[50px] rounded-full")}
        >
          {TEMPLATE_CHANNELS.map((c) => (
            <option key={c} value={c}>
              {CHANNEL_LABEL[c]}
            </option>
          ))}
        </select>
        {errors.channel && <span className="text-danger pl-2 text-xs">{errors.channel}</span>}
      </label>
      {channel !== "SMS" && (
        <PillField
          name="subject"
          label={channel === "EMAIL" ? "Subject" : "Title (for messages inside the 24-hour window)"}
          maxLength={150}
          value={subject}
          error={errors.subject}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
            setSubject(e.target.value);
            clear("subject");
          }}
        />
      )}
      <div className="flex flex-wrap items-end gap-2 pt-3">
        <label className="flex min-w-40 flex-1 flex-col gap-1.5 text-[13px] font-semibold">
          <span className="pl-2">For campaign</span>
          <select
            name="purpose"
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            className={cn(FIELD, "h-[46px] rounded-full")}
          >
            <option value="">Any</option>
            {CAMPAIGN_PLAYS.map((p) => (
              <option key={p.key} value={p.key}>
                {p.title}
              </option>
            ))}
          </select>
        </label>
        <label className="flex w-36 flex-col gap-1.5 text-[13px] font-semibold">
          <span className="pl-2">Language</span>
          <select
            name="language"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className={cn(FIELD, "h-[46px] rounded-full")}
          >
            <option value="en">English</option>
            <option value="bem">Bemba</option>
            <option value="nya">Nyanja</option>
          </select>
        </label>
        <AppButton
          type="button"
          variant="secondary"
          icon={Sparkles}
          loading={drafting}
          onClick={writeWithBrutus}
        >
          Write with Brutus
        </AppButton>
      </div>
      {channel === "EMAIL" && (
        <div className="flex items-center justify-between pt-3">
          <span className="pl-2 text-[13px] font-semibold">Email designer</span>
          <button
            type="button"
            onClick={() => {
              if (designing) {
                setBody(designToText(design));
                setDesign(null);
              } else setDesign(body.trim() ? [{ type: "text", text: body }] : STARTER_DESIGN);
            }}
            className="text-xs font-semibold underline"
          >
            {designing ? "Write as plain text" : "Design with blocks"}
          </button>
        </div>
      )}
      {designing && <EmailDesigner blocks={design} onChange={setDesign} />}
      <input type="hidden" name="design" value={designing ? JSON.stringify(design) : ""} />
      <input type="hidden" name="waHeader" value={channel === "WHATSAPP" ? waHeader : ""} />
      <input type="hidden" name="waFooter" value={channel === "WHATSAPP" ? waFooter : ""} />
      <input type="hidden" name="waCategory" value={channel === "WHATSAPP" ? waCategory : ""} />
      <input type="hidden" name="waName" value={template?.waName ?? ""} />
      <input
        type="hidden"
        name="waButtons"
        value={channel === "WHATSAPP" && waButtons.length ? JSON.stringify(waButtons) : ""}
      />
      {designing && <input type="hidden" name="body" value={shownBody} />}
      <label
        className={cn(
          "flex flex-col gap-1.5 pt-3 text-[13px] font-semibold",
          designing && "hidden",
        )}
      >
        <span className={cn("pl-2", errors.body && "text-danger")}>Message</span>
        <textarea
          ref={bodyRef}
          name={designing ? undefined : "body"}
          rows={isSms ? 5 : 9}
          maxLength={isSms ? SMS_BODY_MAX : BODY_MAX}
          value={body}
          onChange={(e) => {
            setBody(e.target.value);
            clear("body");
          }}
          aria-invalid={errors.body ? true : undefined}
          aria-describedby="template-body-note"
          className={cn(FIELD, "resize-y py-3 leading-relaxed", errors.body && "border-danger")}
        />
        <span
          id="template-body-note"
          className={cn("pl-2 text-xs font-normal", errors.body ? "text-danger" : "text-mute")}
        >
          {errors.body ??
            (isSms
              ? `${smsSizeLabel(body)} before the fields are filled in.`
              : `${body.length} characters.`)}
        </span>
      </label>
      <fieldset className="flex flex-col gap-2 pt-3">
        <legend className="pl-2 text-[13px] font-semibold">Insert a field</legend>
        <p className="text-mute pl-2 text-xs">
          Each is filled in from the record when a rep inserts the template. A field with no value
          is named and holds the send until the rep fills it in.
        </p>
        <div className="flex flex-wrap gap-1.5">
          {MERGE_FIELDS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => insert(fieldToken(f.key))}
              title={`Adds ${fieldToken(f.key)}, for example ${f.example}`}
              className="border-line hover:border-ink bg-card rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors"
            >
              {f.label}
            </button>
          ))}
        </div>
      </fieldset>
      <label className="flex flex-col gap-1.5 pt-3 text-[13px] font-semibold">
        <span className={cn("pl-2", errors.stageKey && "text-danger")}>Offer it at</span>
        <select
          name="stageKey"
          defaultValue={template?.stageKey ?? ""}
          onChange={() => clear("stageKey")}
          className={cn(FIELD, "h-[50px] rounded-full")}
        >
          <option value="">Any stage</option>
          {stages.map((s) => (
            <option key={s.stage} value={s.stage}>
              {s.name} only
            </option>
          ))}
        </select>
        {errors.stageKey && <span className="text-danger pl-2 text-xs">{errors.stageKey}</span>}
      </label>

      {channel === "WHATSAPP" && (
        <WhatsAppParts
          header={waHeader}
          footer={waFooter}
          buttons={waButtons}
          category={waCategory}
          onHeader={setWaHeader}
          onFooter={setWaFooter}
          onButtons={setWaButtons}
          onCategory={setWaCategory}
        />
      )}
      <div className="pt-3">
        {channel === "EMAIL" ? (
          <EmailPreview subject={subject} blocks={designing ? design : null} body={body} />
        ) : channel === "WHATSAPP" ? (
          <WhatsAppPreview header={waHeader} body={body} footer={waFooter} buttons={waButtons} />
        ) : null}
      </div>

      {template && template.approval === "PENDING" && (
        <div className="bg-soft mt-3 flex flex-wrap items-center gap-2 rounded-2xl p-3 text-sm">
          <span className="flex-1">
            Waiting for a manager&apos;s approval. Reps do not see it yet.
          </span>
          {canApprove && (
            <>
              <AppButton
                type="button"
                size="sm"
                variant="secondary"
                loading={working}
                onClick={() => metaAction("reject")}
              >
                Send back
              </AppButton>
              <AppButton
                type="button"
                size="sm"
                loading={working}
                onClick={() => metaAction("approve")}
              >
                Approve
              </AppButton>
            </>
          )}
        </div>
      )}
      {template && channel === "WHATSAPP" && (
        <div className="bg-soft mt-3 flex flex-col gap-2 rounded-2xl p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Meta: <strong>{WA_STATUS_LABEL[template.waStatus]}</strong>
              {template.waName ? <span className="text-mute"> · {template.waName}</span> : null}
            </span>
            {template.waStatus !== "PENDING" && template.waStatus !== "APPROVED" && (
              <AppButton
                type="button"
                size="sm"
                loading={working}
                onClick={() => metaAction("submit")}
              >
                {template.waStatus === "REJECTED" ? "Resubmit to Meta" : "Submit to Meta"}
              </AppButton>
            )}
          </div>
          {template.waReason && <p className="text-mute text-xs">{template.waReason}</p>}
          <p className="text-mute text-xs">
            Only a Meta-approved template can start a WhatsApp conversation, or reach someone who
            has not written in the last 24 hours. Save changes first: a changed template goes back
            to Meta.
          </p>
        </div>
      )}
      {template && channel === "EMAIL" && (
        <div className="mt-3 flex justify-end">
          <AppButton
            type="button"
            size="sm"
            variant="secondary"
            loading={working}
            onClick={() => metaAction("test")}
          >
            Send me a test
          </AppButton>
        </div>
      )}

      {template && (
        <div className="border-line mt-4 flex flex-wrap items-center gap-2 border-t pt-4">
          <AppButton type="button" variant="tertiary" size="sm" onClick={toggle} loading={working}>
            {template.active ? "Switch off" : "Switch on"}
          </AppButton>
          <AppButton
            type="button"
            variant="tertiary"
            size="sm"
            onClick={() => setConfirming(true)}
            disabled={working}
          >
            Delete
          </AppButton>
          <span className="text-mute text-xs">
            {template.active
              ? "Switched off, reps stop seeing it but it is kept."
              : "It is off: reps do not see it."}
          </span>
        </div>
      )}
      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={onDone} disabled={saving}>
          Cancel
        </AppButton>
        <AppButton type="submit" loading={saving}>
          {template ? "Save template" : "Add template"}
        </AppButton>
      </DrawerActions>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={template ? `Delete ${template.name}?` : ""}
        description="Reps will no longer be able to insert it. Messages already sent stay as they are."
        actionLabel="Delete"
        destructive
        busy={working}
        onConfirm={remove}
      />
    </form>
  );
}
