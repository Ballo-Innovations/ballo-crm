"use client";

import { useState, useTransition } from "react";
import { CheckCircle2, XCircle } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { PillField } from "@/components/shared/pill-field";
import { cn } from "@/lib/utils";
import { decideQuoteAction } from "@/modules/quotes/actions";

const FIELD =
  "bg-soft focus:bg-card focus:border-ink rounded-[18px] border-[1.5px] border-transparent px-4 text-[15px] font-normal outline-none";

/** Accept or decline (E15-04): a name for either, and a reason when declining. */
export function DecideForm({ token, sellerName }: { token: string; sellerName: string }) {
  const [mode, setMode] = useState<"ACCEPT" | "DECLINE" | null>(null);
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<"ACCEPTED" | "DECLINED" | null>(null);
  const [busy, start] = useTransition();
  const clear = (key: string) =>
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== key)));

  if (done) {
    const accepted = done === "ACCEPTED";
    return (
      <div role="status" className="flex flex-col items-center gap-3 py-6 text-center">
        <span className="bg-soft grid size-14 place-items-center rounded-full">
          {accepted ? <CheckCircle2 className="size-6" /> : <XCircle className="size-6" />}
        </span>
        <h2 className="text-[22px] font-semibold">
          {accepted ? "Thank you, the quote is accepted" : "Thank you for letting us know"}
        </h2>
        <p className="text-mute max-w-[440px] text-sm">
          {accepted
            ? `${sellerName} has been told and will send the contract next.`
            : `${sellerName} has been told why. You can close this page.`}
        </p>
      </div>
    );
  }

  function submit(decision: "ACCEPT" | "DECLINE") {
    setError(null);
    const local: Record<string, string> = {};
    if (!name.trim()) local.name = "Enter your name.";
    if (decision === "DECLINE" && !reason.trim())
      local.reason = "Tell us why, so we can do better.";
    setErrors(local);
    if (Object.keys(local).length) return;
    start(async () => {
      const res = await decideQuoteAction({ token, decision, name, reason });
      if (res.ok) setDone(res.data.status === "ACCEPTED" ? "ACCEPTED" : "DECLINED");
      else {
        setErrors(res.error.fields ?? {});
        setError(res.error.message);
      }
    });
  }

  if (!mode) {
    return (
      <div className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Ready to go ahead?</h2>
        <p className="text-mute text-sm">
          Accept the quote and {sellerName} will prepare the contract, or decline and tell us why.
        </p>
        <div className="flex flex-wrap gap-2">
          <AppButton variant="hero" size="lg" icon={CheckCircle2} onClick={() => setMode("ACCEPT")}>
            Accept quote
          </AppButton>
          <AppButton variant="secondary" size="lg" onClick={() => setMode("DECLINE")}>
            Decline
          </AppButton>
        </div>
      </div>
    );
  }

  const accepting = mode === "ACCEPT";
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        submit(mode);
      }}
      noValidate
    >
      <h2 className="text-lg font-semibold">
        {accepting ? "Accept the quote" : "Decline the quote"}
      </h2>
      <PillField
        label="Your full name"
        autoComplete="name"
        value={name}
        error={errors.name}
        onChange={(e) => {
          setName(e.target.value);
          clear("name");
        }}
      />
      {!accepting && (
        <label className="flex flex-col gap-1.5 pt-3 text-[13px] font-semibold">
          <span className={cn("pl-2", errors.reason && "text-danger")}>Why not?</span>
          <textarea
            rows={3}
            maxLength={1000}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              clear("reason");
            }}
            aria-invalid={errors.reason ? true : undefined}
            aria-describedby={errors.reason ? "decline-reason-note" : undefined}
            className={cn(FIELD, "resize-y py-3 leading-relaxed", errors.reason && "border-danger")}
          />
          {errors.reason && (
            <span id="decline-reason-note" className="text-danger pl-2 text-xs font-normal">
              {errors.reason}
            </span>
          )}
        </label>
      )}
      {accepting && (
        <p className="text-mute pl-2 text-xs">
          Accepting tells {sellerName} to prepare the contract. Nothing is signed yet.
        </p>
      )}
      {error && !Object.keys(errors).length && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2 pt-2">
        <AppButton
          type="submit"
          variant={accepting ? "hero" : "destructive"}
          size="lg"
          loading={busy}
        >
          {accepting ? "Accept quote" : "Decline quote"}
        </AppButton>
        <AppButton variant="tertiary" size="lg" onClick={() => setMode(null)} disabled={busy}>
          Back
        </AppButton>
      </div>
    </form>
  );
}
