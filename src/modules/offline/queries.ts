// offline module - reads (E21-19): the copy the installed app keeps for when there is no signal.
// Every part comes from the module that owns it, with that module's own visibility rules, for
// one organisation (ADR-005).

import "server-only";

import type { SessionUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { formatFor, type Formatter } from "@/lib/format";
import { getOrganisationLocale } from "@/lib/organisation";
import { can } from "@/lib/rbac";
import { tenantDb } from "@/lib/tenant-db";
import { getAccountOverview, listContacts } from "@/modules/accounts/queries";
import { getBriefing, type Briefing } from "@/modules/briefing/queries";
import { getEvent, listEvents } from "@/modules/events/queries";
import { getIndustryView } from "@/modules/industry/queries";
import { word } from "@/modules/industry/service";
import { getCurrentOrganisation } from "@/modules/organisations/queries";
import { getLead, getOpportunity, getStageConfig } from "@/modules/pipeline/queries";
import { stageName } from "@/modules/pipeline/service";
import { LEAD_STATUS_LABEL } from "@/modules/pipeline/types";
import { listMyTasks } from "@/modules/tasks/queries";
import type { TaskView } from "@/modules/tasks/types";

import {
  accountRecord,
  eventsSoon,
  leadRecord,
  offlineBriefing,
  offlineEvent,
  offlineTasks,
  opportunityRecord,
} from "./service";
import type { OfflineEvent, OfflineRecord, OfflineSnapshot, RecordRef } from "./types";

type TodayTasks = { overdue: TaskView[]; today: TaskView[] };

/** A part this role may not read is left empty; any other failure is a real one. */
async function allowed<T>(read: () => Promise<T>, empty: T): Promise<T> {
  try {
    return await read();
  } catch (err) {
    if (err instanceof AppError && err.code === "FORBIDDEN") return empty;
    throw err;
  }
}

type Words = { account: string; lead: string; deal: string };

async function recordFor(
  user: SessionUser,
  ref: RecordRef,
  fmt: Formatter,
  words: Words,
): Promise<OfflineRecord | null> {
  if (ref.type === "account") {
    const [overview, people] = await Promise.all([
      getAccountOverview(user, ref.id),
      listContacts(user, ref.id),
    ]);
    if (!overview) return null;
    return accountRecord(
      { ...overview, pipelineLabel: fmt.valueCompact(overview.pipeline) },
      people ?? [],
      words,
    );
  }
  if (ref.type === "lead") {
    const lead = await getLead(user, ref.id);
    return lead ? leadRecord(lead, LEAD_STATUS_LABEL[lead.status], words) : null;
  }
  const deal = await getOpportunity(user, ref.id);
  if (!deal) return null;
  const stages = await getStageConfig(tenantDb(user.organisationId));
  return opportunityRecord(
    deal,
    {
      stage: stageName(stages, deal.stage),
      value: fmt.value(deal.amount),
      closes: fmt.day(deal.closeDate),
    },
    words,
  );
}

/**
 * Everything the installed app keeps: today's and overdue tasks, the briefing, the records the
 * person opened lately (those they may still see) and the lists of the next events.
 */
export async function getOfflineSnapshot(
  user: SessionUser,
  recent: readonly RecordRef[],
  now: Date = new Date(),
): Promise<OfflineSnapshot> {
  const [organisation, locale, industry] = await Promise.all([
    getCurrentOrganisation(user, now),
    getOrganisationLocale(user.organisationId),
    getIndustryView(user.organisationId),
  ]);
  const fmt = formatFor(locale);
  const words: Words = {
    account: word(industry.vocabulary, "account"),
    lead: word(industry.vocabulary, "lead"),
    deal: word(industry.vocabulary, "deal"),
  };
  const [tasks, briefing, records, events] = await Promise.all([
    allowed<TodayTasks>(async () => (await listMyTasks(user, "mine", now)).buckets, {
      overdue: [],
      today: [],
    }),
    allowed<Briefing>(() => getBriefing(user, now), { items: [], changes: [] }),
    Promise.all(recent.map((ref) => allowed(() => recordFor(user, ref, fmt, words), null))),
    allowed<OfflineEvent[]>(async () => {
      const soon = eventsSoon(await listEvents(user, "upcoming", now), now);
      const details = await Promise.all(soon.map((e) => getEvent(user, e.id)));
      return details.flatMap((e) =>
        e ? [offlineEvent(e, `${fmt.weekday(e.startsAt)}, ${fmt.time(e.startsAt)}`)] : [],
      );
    }, []),
  ]);
  return {
    identity: {
      userId: user.id,
      organisationId: user.organisationId,
      userName: user.name,
      organisationName: organisation?.name ?? "",
    },
    takenAt: now.toISOString(),
    takenAtLabel: fmt.dateTime(now),
    today: fmt.isoDate(now),
    tasks: offlineTasks(tasks, (iso) => fmt.date(iso, { year: false })),
    briefing: { items: offlineBriefing(briefing.items), changes: briefing.changes },
    records: records.flatMap((r) => (r ? [r] : [])),
    events,
    canLog: can(user, "engagement.log"),
  };
}
