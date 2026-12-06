// assist module - Research by name for the new-account form (design system, "AI input modes on
// forms"). A web search for the company, its own site read, and the account fields read from
// that text (Brutus, or the rules). Nothing is saved; the values fill the form to be checked.

import "server-only";

import { z } from "zod";

import { organisationPlan } from "@/lib/organisation";
import { leadAllowance } from "@/lib/plans";
import { assertCan, type RbacUser } from "@/lib/rbac";
import { fetchPage } from "@/modules/integrations/web/fetch-page";
import { webSearch } from "@/modules/integrations/web/search";

import { fillMore } from "./fill-more";
import type { FillResult } from "./types";

export const researchInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Type the company's name.")
    .max(120, "Keep the name under 120 characters."),
});

export type ResearchCandidate = { title: string; url: string; snippet: string };
export type ResearchResult = FillResult & {
  /** The page the values came from, shown so the person can tell it is the right company. */
  from: ResearchCandidate | null;
  /** Other matches, to pick instead. */
  others: ResearchCandidate[];
  /** Set when no search could be made (no provider configured, or today's searches used). */
  unavailable: string | null;
};

/** Directories and social sites: never the company's own site. */
const NOT_OWN_SITE =
  /(facebook|linkedin|instagram|twitter|x\.com|youtube|wikipedia|yellowpages|zambiayp|bizzambia|tiktok|glassdoor|indeed|crunchbase|opencorporates)\./i;

export async function researchCompany(
  user: RbacUser,
  raw: unknown,
  pickUrl?: string,
): Promise<ResearchResult> {
  assertCan(user, "records.edit");
  const { name } = researchInputSchema.parse(raw);
  const plan = await organisationPlan(user.organisationId);
  const searches = plan ? leadAllowance(plan).searches : 0;

  const outcome = await webSearch(user.organisationId)(
    `"${name}" company`,
    { region: "ZM", limit: 8 },
    { scope: user.organisationId, dailyLimit: Math.max(searches, 20) },
  );
  const results: ResearchCandidate[] = outcome.results.map((r) => ({
    title: r.title,
    url: r.url,
    snippet: r.snippet,
  }));
  if (results.length === 0) {
    const values: Record<string, string> = { name };
    return {
      values,
      source: "rules",
      from: null,
      others: [],
      unavailable: outcome.capped
        ? "Today's web searches are used up. Fill the rest in the form."
        : outcome.provider === null
          ? "Web search is not set up, or did not answer. Fill the rest in the form."
          : "Nothing came up for that name. Check the spelling, or fill the form.",
    };
  }

  const own = results.filter((r) => !NOT_OWN_SITE.test(r.url));
  const chosen = (pickUrl && results.find((r) => r.url === pickUrl)) || own[0] || results[0]!;
  const page = await fetchPage(user.organisationId, chosen.url);
  const pageText = page.ok ? page.page.text.slice(0, 8000) : "";
  // The snippets help when the site is thin or refuses robots; the page comes first.
  const source = [
    `${chosen.title}\n${chosen.url}\n${chosen.snippet}`,
    pageText,
    ...results.slice(0, 4).map((r) => r.snippet),
  ]
    .filter(Boolean)
    .join("\n\n");

  const fill = await fillMore(user, "account", source);
  const values = { ...fill.values };
  if (!values.name) values.name = name;
  if (!values.website && !NOT_OWN_SITE.test(chosen.url)) {
    values.website = new URL(chosen.url).hostname.replace(/^www\./, "");
  }
  return {
    values,
    source: fill.source,
    from: chosen,
    others: results.filter((r) => r.url !== chosen.url).slice(0, 4),
    unavailable: null,
  };
}
