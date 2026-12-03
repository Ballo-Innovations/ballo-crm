"use client";

import { useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, RefreshCw, Sparkles } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { useFormat } from "@/components/shared/organisation-locale";
import { regenerateRecommendationsAction } from "@/modules/intelligence/actions";
import type { RecommendationCard } from "@/modules/intelligence/types";

/**
 * The account's top three cross-sell recommendations (E5-03): product, adoption probability,
 * estimated value, the reasons from the rule engine and one or two sentences around them.
 * "Create opportunity" opens the new-deal form prefilled with the product and its list price.
 */
export function RecommendationCards({
  accountId,
  cards,
  canCreate,
  canRegenerate,
  rulesOn = true,
}: {
  accountId: string;
  cards: RecommendationCard[];
  /** False when the organisation has no recommendation rules switched on (E12-20). */
  rulesOn?: boolean;
  canCreate: boolean;
  canRegenerate: boolean;
}) {
  const router = useRouter();
  const fmt = useFormat();
  const [busy, start] = useTransition();

  function regenerate() {
    start(async () => {
      const res = await regenerateRecommendationsAction(accountId);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      notify.success(
        res.data.ai > 0 ? "Recommendations rewritten" : "Recommendations refreshed (template text)",
      );
      router.refresh();
    });
  }

  return (
    <section aria-labelledby="reco-h" className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <h3 id="reco-h" className="text-[15px] font-semibold">
          Recommended next
        </h3>
        {canRegenerate && cards.length > 0 && (
          <AppButton
            variant="tertiary"
            size="sm"
            icon={RefreshCw}
            loading={busy}
            onClick={regenerate}
          >
            Regenerate
          </AppButton>
        )}
      </div>
      {cards.length === 0 ? (
        <p className="text-mute text-sm" data-testid="recommendations-empty">
          {rulesOn
            ? "No recommendation right now: this account already has what the rules would suggest."
            : "No recommendations yet: your organisation has no recommendation rules switched on. An admin can add them in Settings, Recommendations."}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {cards.map((c) => (
            <li
              key={c.productCode}
              data-testid="recommendation-card"
              className="bg-soft flex flex-col gap-2 rounded-[20px] px-3.5 py-3.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm leading-tight font-semibold">{c.productName}</p>
                  <p className="text-mute text-xs">
                    {fmt.moneyCompact(c.estimatedValue)} a year at list price
                  </p>
                </div>
                <span
                  data-testid="recommendation-probability"
                  title="Adoption probability"
                  className="bg-ink text-shell shrink-0 rounded-full px-2.5 py-[3px] text-xs font-bold tabular-nums"
                >
                  {Math.round(c.probability * 100)}%
                </span>
              </div>
              {c.hold && (
                <div
                  data-recommendation-hold
                  className="border-ink flex flex-col gap-1 rounded-2xl border px-3 py-2"
                >
                  <span className="text-xs font-bold">{c.hold.label}</span>
                  <span className="text-xs leading-snug">{c.hold.why}</span>
                </div>
              )}
              <p data-testid="recommendation-narrative" className="text-[13px] leading-snug">
                {c.narrativeSource === "ai" && (
                  <Sparkles
                    aria-label="Written by AI"
                    className="mr-1 inline size-3.5 align-[-2px]"
                  />
                )}
                {c.narrative}
              </p>
              {/* The template sentence already lists the reasons; the list is for AI-written text. */}
              {c.narrativeSource === "ai" && (
                <ul
                  aria-label="Reasons"
                  className="text-mute flex list-disc flex-col gap-0.5 pl-4 text-xs"
                >
                  {c.reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              )}
              <span className="flex flex-wrap gap-x-3 gap-y-1">
                <Link
                  href={`/products?open=${encodeURIComponent(c.productCode)}`}
                  className="text-xs font-semibold underline underline-offset-2"
                >
                  Product sheet
                </Link>
                <Link
                  href={`/materials?product=${encodeURIComponent(c.productCode)}`}
                  className="text-xs font-semibold underline underline-offset-2"
                >
                  Proof material
                </Link>
              </span>
              {canCreate && (
                <Link
                  href={`/pipeline?open=new&account=${accountId}&product=${c.productCode}`}
                  aria-label={`Create opportunity for ${c.productName}`}
                  className="bg-card hover:bg-line inline-flex h-[34px] w-fit items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold transition-colors"
                >
                  <Plus aria-hidden className="size-3.5" />
                  Create opportunity
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
