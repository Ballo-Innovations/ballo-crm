"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  Pencil,
  RefreshCw,
  Send,
  Workflow,
  X,
  type LucideIcon,
} from "lucide-react";

import { useWord } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
import { DockedDrawer } from "@/components/shared/docked-drawer";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { SEVERITY_LABEL } from "@/modules/cases/types";
import {
  nextReminder,
  renewalAlert,
  renewalValues,
  shortTitle,
  signedCount,
  signerToRemind,
  termMonths,
  termText,
} from "@/modules/contracts/service";
import {
  CONTRACT_STATUS_LABEL,
  type RenewalItem,
  type RenewalSignerView,
} from "@/modules/contracts/types";

import {
  CHIP,
  CHIP_PLAIN,
  LeftChip,
  SeverityPill,
  firstName,
  nDays,
  useWhen,
  type RenewalActions,
} from "./renewal-parts";

const BOX = "bg-soft min-w-0 rounded-[18px] px-4 py-3.5";
const SMALL_LINK =
  "bg-card hover:bg-shell inline-flex h-[34px] shrink-0 items-center rounded-full px-3.5 text-[13px] font-semibold transition-colors";

type Tone = "late" | "ink" | "soft";

/** The one message the modal leads with (`renewalAlert`): red for real problems only. */
function Alert({
  tone,
  icon: Icon,
  title,
  children,
}: {
  tone: Tone;
  icon: LucideIcon;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-[18px] px-3.5 py-3 text-[13px] leading-normal",
        tone === "late" && "text-mute bg-[color-mix(in_srgb,var(--danger)_8%,var(--card))]",
        tone === "ink" && "bg-ink text-shell/75",
        tone === "soft" && "bg-soft text-mute",
      )}
    >
      <Icon
        aria-hidden
        className={cn(
          "mt-0.5 size-4 shrink-0",
          tone === "late" ? "text-danger" : tone === "ink" ? "text-shell" : "text-ink",
        )}
      />
      <span className="min-w-0">
        <b
          className={cn(
            "block text-sm font-semibold",
            tone === "late" ? "text-danger" : tone === "ink" ? "text-shell" : "text-ink",
          )}
        >
          {title}
        </b>
        {children}
      </span>
    </div>
  );
}

/** A line in the Renewal section: icon, what it is, when, and Open. */
function Step({
  icon: Icon,
  title,
  text,
  href,
}: {
  icon: LucideIcon;
  title: string;
  text: string;
  href?: string;
}) {
  return (
    <div className="bg-soft flex flex-wrap items-center gap-3 rounded-2xl py-2.5 pr-2.5 pl-3.5 text-[13px]">
      <Icon aria-hidden className="size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <b className="block font-semibold">{title}</b>
        <span className="text-mute block text-xs leading-normal">{text}</span>
      </div>
      {href && (
        <Link href={href} className={SMALL_LINK} aria-label={`Open ${title}`}>
          Open
        </Link>
      )}
    </div>
  );
}

/**
 * One contract's renewal over the renewals page (list and board): the contract, the account's
 * open cases and the renewal draft, with the next step as the main button. The full contract
 * is a link away (/contracts/[id]).
 */
export function RenewalModal({
  item,
  open,
  onClose,
  actions,
  canAct,
  canDeal,
}: {
  item: RenewalItem | null;
  open: boolean;
  onClose: () => void;
  actions: RenewalActions;
  canAct: boolean;
  canDeal: boolean;
}) {
  const fmt = useFormat();
  const w = useWord();
  const when = useWhen();
  const [withDeal, setWithDeal] = useState(false);
  const itemId = item?.id;
  useEffect(() => setWithDeal(false), [itemId]);
  if (!item) return null;

  const contract = w("contract", { lower: true });
  const deal = w("deal", { lower: true });
  const pipeline = w("pipeline", { lower: true });
  const r = item.renewal;
  const d = item.days;
  const busy = actions.busyId === item.id;
  const remindable = r ? signerToRemind(r.signers) : null;
  const top = item.cases[0];
  const term = termMonths({ startDate: new Date(item.startDate), endDate: new Date(item.endDate) });
  const next = renewalValues(
    {},
    { startDate: new Date(item.startDate), endDate: new Date(item.endDate) },
  );

  const kind = renewalAlert(item);
  let alert: React.ReactNode = null;
  if (kind === "lapsed") {
    alert =
      item.stage === "none" ? (
        <Alert tone="late" icon={AlertTriangle} title="Lapsed with no renewal">
          It ended on {fmt.day(item.endDate)}. Start the renewal now: the draft keeps the same
          terms, and you can change them before it goes out.
        </Alert>
      ) : (
        <Alert tone="late" icon={AlertTriangle} title="Lapsed, and the renewal is not signed">
          It ended on {fmt.day(item.endDate)}.{" "}
          {item.stage === "draft" && r
            ? `The draft made ${when(r.createdAt)} has not been sent yet.`
            : r
              ? `It went out ${r.sentAt ? when(r.sentAt) : "for signature"} and ${signedCount(r.signers)} of ${r.signers.length} have signed.`
              : null}
        </Alert>
      );
  } else if (kind === "case" && top) {
    alert = (
      <Alert
        tone="late"
        icon={AlertTriangle}
        title={`A ${SEVERITY_LABEL[top.severity].toLowerCase()} case is open`}
      >
        &ldquo;{top.subject}&rdquo;, opened {when(top.openedAt)}.{" "}
        {item.stage === "out"
          ? "The renewal is out for signature: resolve it before they sign."
          : "Resolve it before the renewal goes out for signature."}
      </Alert>
    );
  } else if (kind === "start") {
    alert = (
      <Alert
        tone="ink"
        icon={Clock}
        title={`${d === 0 ? "Ends today" : `Ends in ${nDays(d)}`} and no renewal is started`}
      >
        {item.notifiedMark
          ? `${item.owner.name} has had the ${item.notifiedMark} day reminder email.`
          : `${item.owner.name} is emailed 90, 60 and 30 days before the end.`}
      </Alert>
    );
  } else if (kind === "send") {
    alert = (
      <Alert
        tone="ink"
        icon={Clock}
        title={`${d === 0 ? "Ends today" : `Ends in ${nDays(d)}`} and the draft is not sent`}
      >
        Check it and send it for signature.
      </Alert>
    );
  } else if (kind === "reminder") {
    const rem = nextReminder(d, new Date(item.endDate));
    if (rem) {
      alert = (
        <Alert tone="soft" icon={Bell} title={`Next reminder on ${fmt.day(rem.on)}`}>
          The {rem.mark} day email goes to {item.owner.name}, unless a renewal is started first.
        </Alert>
      );
    }
  }

  let renewal: React.ReactNode;
  if (!r) {
    renewal = (
      <>
        <Step
          icon={RefreshCw}
          title="No renewal yet"
          text={`The draft runs ${fmt.day(next.startDate!)} to ${fmt.day(next.endDate!)} at ${fmt.money(item.annualValue)} a year, on the same terms. You can edit it before sending.`}
        />
        {canAct && canDeal && (
          <label className="mt-3 inline-flex cursor-pointer items-center gap-2.5 text-sm font-medium">
            <KitCheckbox checked={withDeal} onChange={() => setWithDeal((v) => !v)} />
            Also add a renewal {deal} to the {pipeline}
          </label>
        )}
      </>
    );
  } else if (item.stage === "draft") {
    renewal = (
      <>
        <Step
          icon={Pencil}
          title={r.title}
          text={`Draft, made ${when(r.createdAt)}. Runs ${fmt.day(r.startDate)} to ${fmt.day(r.endDate)}. Not sent yet.`}
          href={`/contracts/${r.id}`}
        />
        {r.dealId && (
          <p className="text-mute mt-2.5 flex items-center gap-2 text-[13px]">
            <Workflow aria-hidden className="size-4 shrink-0" />
            <span>
              A renewal {deal} is in the {pipeline} too, closing {fmt.day(item.endDate)}.{" "}
              <Link href={`/pipeline?open=${r.dealId}`} className="text-ink font-semibold underline">
                Open the {deal}
              </Link>
            </span>
          </p>
        )}
      </>
    );
  } else if (item.stage === "out") {
    renewal = (
      <>
        <Step
          icon={Send}
          title={r.title}
          text={`Sent ${r.sentAt ? when(r.sentAt) : "for signature"}. ${signedCount(r.signers)} of ${r.signers.length} signed.`}
          href={`/contracts/${r.id}`}
        />
        <ol aria-label="Signers" className="mt-2.5 flex flex-col gap-2">
          {r.signers.map((s) => (
            <li key={s.id} className="flex items-center gap-2.5 px-1 text-[13px]">
              <EntityAvatar name={s.name} size={24} />
              <span className="min-w-0 flex-1">
                <b className="block font-semibold">{s.name}</b>
                <span className="text-mute block text-xs">{signerState(s, when)}</span>
              </span>
              {canAct && remindable?.id === s.id ? (
                <AppButton
                  variant="tertiary"
                  size="sm"
                  icon={Bell}
                  loading={busy}
                  onClick={() => void actions.remind(item)}
                  aria-label={`Remind ${s.name} to sign`}
                >
                  Remind
                </AppButton>
              ) : s.signedAt ? (
                <Check aria-label="Signed" className="size-4 shrink-0" />
              ) : null}
            </li>
          ))}
        </ol>
      </>
    );
  } else {
    renewal = (
      <Step
        icon={CheckCircle2}
        title={r.signedAt ? `Renewed: signed ${fmt.day(r.signedAt)}` : "Renewed"}
        text={`${r.title} starts on ${fmt.day(r.startDate)}.`}
        href={`/contracts/${r.id}`}
      />
    );
  }

  const primary = !canAct ? null : item.stage === "none" ? (
    <AppButton
      icon={RefreshCw}
      loading={busy}
      onClick={() => void actions.start(item, canDeal && withDeal)}
      className="max-md:order-first max-md:w-full"
    >
      Start renewal
    </AppButton>
  ) : item.stage === "draft" ? (
    <AppButton
      icon={Send}
      onClick={() => actions.send(item)}
      className="max-md:order-first max-md:w-full"
    >
      Send for signature
    </AppButton>
  ) : item.stage === "out" && remindable ? (
    <AppButton
      icon={Bell}
      loading={busy}
      onClick={() => void actions.remind(item)}
      className="max-md:order-first max-md:w-full"
    >
      Remind {firstName(remindable.name)}
    </AppButton>
  ) : null;

  return (
    <DockedDrawer
      open={open}
      onClose={onClose}
      title={item.accountName}
      subtitle={`${shortTitle(item.title, item.accountName)} · ${item.templateName}`}
      avatar={<EntityAvatar name={item.accountName} size={40} />}
      footer={
        <div className="flex w-full flex-wrap items-center gap-2.5">
          <Link
            href={`/contracts/${item.id}`}
            className="hover:bg-soft inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors"
          >
            <ArrowUpRight aria-hidden className="size-4" />
            Open the full {contract}
          </Link>
          <span className="flex-1 max-md:hidden" />
          {primary}
        </div>
      }
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <LeftChip item={item} long />
        <span className={cn(CHIP, CHIP_PLAIN, "font-medium")}>
          {d < 0 ? <X aria-hidden /> : <CheckCircle2 aria-hidden />}
          {CONTRACT_STATUS_LABEL[item.status]}
        </span>
        <span className={cn(CHIP, CHIP_PLAIN, "pl-1 font-medium")} title={`${w("account")} owner`}>
          <EntityAvatar name={item.owner.name} size={24} className="size-5 text-[8px]" />
          {item.owner.name}
        </span>
      </div>
      {alert}
      <div className="grid gap-3 md:grid-cols-2">
        <section className={BOX} aria-labelledby="renewal-contract">
          <h3 id="renewal-contract" className="mb-2 text-sm font-semibold">
            This {contract}
          </h3>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3.5 gap-y-1.5 text-[13px]">
            <dt className="text-mute">Annual value</dt>
            <dd className="tabular-nums">{fmt.money(item.annualValue)}</dd>
            <dt className="text-mute">Term</dt>
            <dd className="tabular-nums">
              {fmt.day(item.startDate)} to {fmt.day(item.endDate)}
            </dd>
            <dt className="text-mute">Length</dt>
            <dd>{termText(term)}</dd>
            <dt className="text-mute">{w("account")} signatory</dt>
            <dd className="[overflow-wrap:anywhere]">
              {item.signatory
                ? [item.signatory.name, item.signatory.title].filter(Boolean).join(", ")
                : "Not on the contract"}
            </dd>
            <dt className="text-mute">Template</dt>
            <dd className="[overflow-wrap:anywhere]">{item.templateName}</dd>
          </dl>
        </section>
        <section className={BOX} aria-labelledby="renewal-cases">
          <h3 id="renewal-cases" className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
            Open cases
            {item.cases.length > 0 && (
              <span className="bg-card rounded-full px-1.5 text-xs font-bold tabular-nums">
                {item.cases.length}
              </span>
            )}
          </h3>
          {item.cases.length ? (
            <ul className="flex flex-col gap-2.5">
              {item.cases.map((c) => (
                <li key={c.id} className="flex items-start gap-2">
                  <SeverityPill severity={c.severity} />
                  <span className="min-w-0 flex-1 text-[13px]">
                    <b className="block font-semibold">{c.subject}</b>
                    <span className="text-mute block text-xs">
                      {c.status === "PENDING" ? "Pending" : "Open"}, opened {when(c.openedAt)}
                    </span>
                  </span>
                  <Link
                    href={`/accounts/${item.accountId}?section=cases`}
                    aria-label={`Open the case: ${c.subject}`}
                    className={SMALL_LINK}
                  >
                    Open
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-mute text-[13px] leading-normal">
              No open cases on this {w("account", { lower: true })}.
            </p>
          )}
        </section>
      </div>
      <section aria-labelledby="renewal-draft">
        <h3 id="renewal-draft" className="mb-2 text-sm font-semibold">
          Renewal
        </h3>
        {renewal}
      </section>
    </DockedDrawer>
  );
}

function signerState(s: RenewalSignerView, when: (at: string) => string) {
  if (s.signedAt) return `Signed ${when(s.signedAt)}`;
  if (s.state === "ready") {
    return s.viewedAt ? `Their turn, opened it ${when(s.viewedAt)}` : "Their turn, not opened yet";
  }
  if (s.state === "expired") return "Their link has expired: remind them for a new one";
  if (s.state === "waiting") return "Signs after the signer before";
  return "Signing is closed";
}
