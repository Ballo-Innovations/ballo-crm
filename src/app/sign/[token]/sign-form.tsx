"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { CheckCircle2, PenLine } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { signContractAction } from "@/modules/contracts/actions";

/** Draw-to-sign pad (design system "Signature"): a canvas, pen width varying with speed. */
function useSignaturePad() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [inked, setInked] = useState(false);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    const size = () => {
      const r = el.getBoundingClientRect();
      el.width = Math.round(r.width * ratio);
      el.height = Math.round(r.height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#141412";
      setInked(false);
    };
    size();
    let last: { x: number; y: number; t: number } | null = null;
    const at = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top, t: e.timeStamp };
    };
    const down = (e: PointerEvent) => {
      el.setPointerCapture(e.pointerId);
      last = at(e);
    };
    const move = (e: PointerEvent) => {
      if (!last) return;
      const p = at(e);
      const speed = Math.hypot(p.x - last.x, p.y - last.y) / Math.max(1, p.t - last.t);
      ctx.lineWidth = Math.max(1.2, Math.min(3.2, 3.4 - speed * 1.2));
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      last = p;
      setInked(true);
    };
    const up = () => {
      last = null;
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    window.addEventListener("resize", size);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      window.removeEventListener("resize", size);
    };
  }, []);

  const clear = () => {
    const el = canvas.current;
    el?.getContext("2d")?.clearRect(0, 0, el.width, el.height);
    setInked(false);
  };
  const toDataUrl = () => canvas.current?.toDataURL("image/png") ?? "";
  return { canvas, inked, clear, toDataUrl };
}

/** Sign with the pad, agree, submit. The signature, time and IP go into the signed PDF. */
export function SignForm({
  token,
  name,
  orgName,
}: {
  token: string;
  name: string;
  orgName: string;
}) {
  const pad = useSignaturePad();
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, start] = useTransition();

  if (done) {
    return (
      <div role="status" className="flex flex-col items-center gap-3 py-6 text-center">
        <span className="bg-ink text-shell grid size-14 place-items-center rounded-full">
          <CheckCircle2 className="size-6" />
        </span>
        <h2 className="text-[22px] font-semibold">Thank you, {name}. The contract is signed.</h2>
        <p className="text-mute max-w-[420px] text-sm">
          {done === "SIGNED"
            ? `Everyone has now signed. We've emailed you a link to the signed copy from ${orgName}.`
            : "Your signature is in. The next signer has been emailed."}
        </p>
      </div>
    );
  }

  function submit() {
    setError(null);
    start(async () => {
      const res = await signContractAction({ token, signature: pad.toDataUrl(), consent });
      if (res.ok) setDone(res.data.status);
      else setError(res.error.message);
    });
  }

  const ready = pad.inked && consent;
  return (
    <div className="flex flex-col gap-3">
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <PenLine className="size-5" aria-hidden /> Sign as {name}
      </h2>
      {/* The pad stays light in both themes so the ink matches the PDF. */}
      <div className="relative h-[170px] touch-none overflow-hidden rounded-[20px] bg-[#efede6]">
        <canvas
          ref={pad.canvas}
          role="img"
          aria-label="Signature pad: draw your signature"
          data-signature-pad
          className="absolute inset-0 size-full cursor-crosshair"
        />
        <span
          aria-hidden
          className="pointer-events-none absolute right-6 bottom-[42px] left-6 border-b-[1.5px] border-dashed border-[#a8a399]"
        />
        <span
          aria-hidden
          className="pointer-events-none absolute bottom-12 left-6 text-xl text-[#a8a399]"
        >
          ×
        </span>
        {!pad.inked && (
          <span className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-[#6f6b62]">
            Sign here with your mouse or finger
          </span>
        )}
        {pad.inked && (
          <button
            type="button"
            onClick={pad.clear}
            className="absolute top-2.5 right-2.5 rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#141412]"
          >
            Clear
          </button>
        )}
      </div>
      <div className="flex items-start gap-2.5 text-[13px]">
        <span className="pt-0.5">
          <KitCheckbox id="sign-consent" checked={consent} onChange={() => setConsent((c) => !c)} />
        </span>
        <label htmlFor="sign-consent" className="text-mute leading-normal">
          I agree to sign this contract electronically. My signature, the time and my IP address are
          stamped into the signed PDF.
        </label>
      </div>
      {error && (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <AppButton variant="hero" size="lg" loading={busy} disabled={!ready} onClick={submit}>
          {busy ? "Signing…" : "Sign contract"}
        </AppButton>
        {!ready && (
          <span className="text-mute text-xs">
            {!pad.inked ? "Add a signature to continue" : "Tick the box to continue"}
          </span>
        )}
      </div>
    </div>
  );
}
