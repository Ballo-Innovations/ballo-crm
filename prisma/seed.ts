/**
 * Seed entry point: `pnpm db:seed` (add `--reset` to wipe first).
 * `pnpm db:seed --platform-admin=<email>` only makes that existing user a platform admin.
 *
 * Everything lands in one demo organisation, "Luangwa Networks" (ADR-005); a second, "Ballo", is
 * the platform's own. Seed v0 (E0-10): the 8 demo users, the product catalogue and 5 accounts with their
 * subscriptions, and the 3 contract templates. Seed v1 (E10-01, prisma/seed-demo.ts) adds the demo around them: 60 accounts in
 * all, 180 contacts, 110 subscriptions, 150 deals, 600 engagement events and 25 contracts.
 *
 * `--minimal` stops after v0: the end-to-end tests (CI) are written against those 5 accounts.
 * Safe to run again: without `--reset` it updates v0 in place and adds the demo only once; with
 * `--reset` it wipes every table first. Either way the result is the same.
 */
import { randomBytes } from "node:crypto";

import {
  CampaignStatus,
  LeadChannel,
  LeadKind,
  LeadStatus,
  Prisma,
  PrismaClient,
  Tier,
  type Grade,
} from "@prisma/client";
import bcrypt from "bcryptjs";

import { GRADE_THRESHOLDS } from "../src/modules/intelligence/service";
import { LOST_STAGE, WON_STAGE } from "../src/modules/pipeline/types";
import { addDays, buildPlan } from "../src/modules/studio/service";
import { EMPTY_BRAND_KIT, type BrandKit } from "../src/modules/studio/types";
import { STARTER_TEMPLATES, templateKey } from "../src/modules/templates/service";

import { buildDemoCampaigns, type SeedCampaign, type SeedSend } from "./seed-campaigns";
import { buildDemo, demoStageHistory, demoSubscriptionStart, SEED_TODAY } from "./seed-demo";
import {
  DEMO_PASSWORD,
  DEMO_PLATFORM_ADMIN,
  MSA_TEMPLATE,
  platformAdminEmailArg,
  seedAccounts,
  seedCompetitors,
  seedContractTemplates,
  seedLeadProfile,
  seedLeads,
  seedPlaybook,
  seedSuggestedLeads,
  seedProducts,
  seedRecommendationRules,
  seedsDemoPlatformAdmin,
  seedSheets,
  seedTasks,
  seedTeams,
  seedUsers,
} from "./seed-data";
import { LEAD_SOURCE_SEED } from "./seed-lead-sources";
import { keyAccountPlansDemo } from "./seed-key-accounts";
import { renewalsDemoPlan } from "./seed-renewals";

/** The demo organisation (ADR-005). A fixed id, so every run and every environment agree. */
const DEMO_ORG = {
  id: "org_demo",
  name: "Luangwa Networks",
  slug: "luangwa",
  industry:
    "Connectivity, data-centre and cloud services for banks, mines, government and large companies.",
};
/** The demo's brand kit (Content studio): fictional words for Luangwa Networks. */
const DEMO_BRAND_KIT: BrandKit = {
  ...EMPTY_BRAND_KIT,
  tagline: "Business internet that stays up",
  value:
    "Fibre, data centre space and cloud for Zambian businesses, with local engineers on call day and night.",
  tones: ["Friendly", "Professional", "Direct"],
  avoidWords: ["cheap", "guaranteed", "unlimited"],
  customers: "Banks, mines, schools and growing businesses in Lusaka and the Copperbelt",
  headingFont: "Urbanist",
  bodyFont: "Inter",
  products: [
    {
      id: "demo-fibre",
      name: "Dedicated Fibre Internet",
      description: "A line of your own, the same speed up and down.",
      price: "",
      link: "",
    },
    {
      id: "demo-colo",
      name: "Colocation (rack)",
      description: "Rack space in our Lusaka data centre, with power and cooling looked after.",
      price: "",
      link: "",
    },
  ],
  good: [
    {
      id: "demo-good",
      text: "Hi {{contact_first_name}}, your branch could be on fibre by month end. Reply YES and we will book a site survey.",
      why: "Short, one clear next step",
    },
  ],
  bad: [
    {
      id: "demo-bad",
      text: "DON'T MISS OUT!!! Cheapest internet in town",
      why: "Shouting, and cheapest undersells us",
    },
  ],
};

/** BalloCRM's own organisation: the "talk to sales" form writes its leads here (PLATFORM_ORG_SLUG). */
const PLATFORM_ORG = { id: "org_ballo", name: "Ballo", slug: "ballo" };

/** Organisations, users and memberships: the platform's own tables. */
const platform = new PrismaClient();

/**
 * The demo organisation's data. Every business table defaults `organisationId` to the session
 * setting `app.organisation_id`, so setting it on this client's connections stamps every row the
 * seed writes, nested ones included. (The app never sets it: there the tenant client stamps rows.)
 */
function tenantUrl(organisationId: string): string {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.searchParams.set("options", `-c app.organisation_id=${organisationId}`);
  return url.toString();
}
const db = new PrismaClient({ datasourceUrl: tenantUrl(DEMO_ORG.id) });
const ORG = { organisationId: DEMO_ORG.id };

// The seed runs in the migrate image, which ships only prisma/ and node_modules (no src/), so it
// hashes with bcryptjs directly. Same library and cost as src/lib/password.ts.
const BCRYPT_COST = 10;

/** Subscriptions started on a fixed date so every run produces identical data. */
const SUBSCRIPTION_START = new Date("2025-01-01T00:00:00Z");

async function wipe() {
  // Every application table, in one statement so foreign keys never get in the way.
  const tables = Prisma.dmmf.datamodel.models.map((model) => `"${model.dbName ?? model.name}"`);
  await platform.$executeRawUnsafe(`TRUNCATE TABLE ${tables.join(", ")} RESTART IDENTITY CASCADE`);
}

/**
 * `pnpm db:seed --platform-admin=<email>`: makes one existing user a platform admin (E12-14) and
 * does nothing else: no reset, no demo data. This is how the first platform admin is set where
 * there is no console to do it from, prod included. The person must have signed up first.
 */
async function grantPlatformAdmin(email: string) {
  const user = await platform.user.findUnique({ where: { email }, select: { id: true } });
  if (!user) throw new Error(`No user with the email ${email}. They must sign up first.`);
  await platform.user.update({ where: { id: user.id }, data: { platformAdmin: true } });
  process.stdout.write(`${email} is now a platform admin. Nothing else was changed.\n`);
}

async function main() {
  const grantTo = platformAdminEmailArg(process.argv);
  if (grantTo) return grantPlatformAdmin(grantTo);

  const reset = process.argv.includes("--reset");
  // Reset wipes data: allowed locally and on dev, by hand on stage, never on prod.
  if (reset && process.env.APP_ENV === "prod") {
    throw new Error("Refusing to run db:seed --reset with APP_ENV=prod.");
  }
  if (reset) await wipe();

  // The demo organisation is past onboarding and on the full plan; Ballo's own is a second one,
  // so the admin belongs to two and the organisation switcher has something to switch to.
  const ready = { plan: "ENTERPRISE", status: "ACTIVE" } as const;
  for (const org of [DEMO_ORG, PLATFORM_ORG]) {
    await platform.organisation.upsert({
      where: { id: org.id },
      update: { ...org, ...ready },
      create: { ...org, ...ready, onboardedAt: new Date() },
    });
  }

  // A promo code to try sign-up with full access, everywhere but prod.
  if (process.env.APP_ENV !== "prod") {
    await platform.promoCode.upsert({
      where: { code: "BALLO-FULL" },
      update: {},
      create: { code: "BALLO-FULL", note: "Demo code from the seed", plan: "ENTERPRISE" },
    });
  }

  // Every organisation's lead sources (E13-04): the missing rows only, so settings stay.
  for (const { id } of await platform.organisation.findMany({ select: { id: true } })) {
    await platform.leadSource.createMany({
      data: LEAD_SOURCE_SEED.map((s) => ({ ...s, organisationId: id })),
      skipDuplicates: true,
    });
  }

  // Teams first (E18-02), so memberships can point at them; managers are set once users exist.
  const teams = new Map<string, string>();
  for (const team of seedTeams()) {
    const saved = await db.team.upsert({
      where: { organisationId_name: { ...ORG, name: team.name } },
      update: {},
      create: { name: team.name },
      select: { id: true },
    });
    teams.set(team.name, saved.id);
  }

  const password = await bcrypt.hash(DEMO_PASSWORD, BCRYPT_COST);
  const users = new Map<string, string>();
  for (const { role, teamId: teamName, ...user } of seedUsers()) {
    // The demo admin runs the platform too, except on prod (E12-14).
    const platformAdmin =
      user.email === DEMO_PLATFORM_ADMIN && seedsDemoPlatformAdmin(process.env.APP_ENV);
    const saved = await platform.user.upsert({
      where: { email: user.email },
      update: { name: user.name, password, ...(platformAdmin ? { platformAdmin } : {}) },
      create: { ...user, password, platformAdmin, lastOrganisationId: DEMO_ORG.id },
    });
    users.set(user.email, saved.id);
    // Role and team belong to the membership, not the person.
    const memberOf = [DEMO_ORG.id, ...(role === "ADMIN" ? [PLATFORM_ORG.id] : [])];
    for (const organisationId of memberOf) {
      // Teams are the demo organisation's only.
      const teamId = organisationId === DEMO_ORG.id && teamName ? teams.get(teamName)! : null;
      await platform.membership.upsert({
        where: { userId_organisationId: { userId: saved.id, organisationId } },
        update: { role, teamId, active: true },
        create: { userId: saved.id, organisationId, role, teamId },
      });
      if (teamId) {
        await db.teamMember.upsert({
          where: { teamId_userId: { teamId, userId: saved.id } },
          update: {},
          create: { teamId, userId: saved.id },
        });
      }
    }
  }
  for (const team of seedTeams()) {
    await db.team.update({
      where: { id: teams.get(team.name)! },
      data: {
        parentTeamId: team.parent ? teams.get(team.parent)! : null,
        managerId: team.managerEmail ? (users.get(team.managerEmail) ?? null) : null,
      },
    });
  }

  const products = seedProducts();
  for (const product of products) {
    await db.product.upsert({
      where: { organisationId_code: { ...ORG, code: product.code } },
      update: product,
      create: product,
    });
  }
  const prices = new Map(products.map((product) => [product.code, product.listPrice]));

  // The lead profile every lead source and the fit score read (E13-45). One per organisation.
  const leadProfile = seedLeadProfile();
  await db.leadProfile.upsert({
    where: { organisationId: DEMO_ORG.id },
    update: leadProfile,
    create: leadProfile,
  });

  // Product sheets (E15-02): every seeded product gets a full sheet; questions replaced each run.
  for (const { code, faqs, specs, ...sheet } of seedSheets()) {
    await db.product.update({
      where: { organisationId_code: { ...ORG, code } },
      data: { ...sheet, specs, knowledgeUpdatedAt: new Date() },
    });
    await db.productFaq.deleteMany({ where: { ...ORG, productCode: code } });
    await db.productFaq.createMany({
      data: faqs.map((f, position) => ({ ...f, position, productCode: code })),
    });
  }

  // Competitors with battlecards (E15-07); the cards are refreshed each run.
  for (const competitor of seedCompetitors()) {
    await db.competitor.upsert({
      where: { organisationId_name: { ...ORG, name: competitor.name } },
      update: competitor,
      create: competitor,
    });
  }

  // Playbook (E15-08): starter discovery guides (refreshed each run) and objections (added
  // once; an objection someone has since edited or deleted is not brought back).
  const playbook = seedPlaybook();
  for (const g of playbook.guides) {
    await db.discoveryGuide.upsert({
      where: {
        organisationId_productCode_stageKey: {
          ...ORG,
          productCode: g.productCode,
          stageKey: g.stageKey,
        },
      },
      update: { questions: g.questions },
      create: g,
    });
  }
  if (!(await db.objection.count({ where: ORG }))) {
    await db.objection.createMany({ data: playbook.objections });
  }

  // Starter message templates (E14-04), three a channel; kept as they are if already there,
  // under today's name or the one with the channel typed in ("SMS: first hello"). Names are
  // unique per channel, so the seed no longer types the channel into them.
  const keptTemplates = new Set(
    (await db.messageTemplate.findMany({ where: ORG, select: { name: true, channel: true } })).map(
      (t) => templateKey(t.channel, t.name),
    ),
  );
  for (const template of STARTER_TEMPLATES) {
    if (keptTemplates.has(templateKey(template.channel, template.name))) continue;
    await db.messageTemplate.upsert({
      where: {
        organisationId_channel_name: { ...ORG, channel: template.channel, name: template.name },
      },
      update: {},
      create: template,
    });
  }

  // Content studio: a brand kit and one content plan, so the studio is not empty in the demo.
  // Added once: a kit or plans the team has since saved are left as they are.
  const studio = await db.organisation.findUniqueOrThrow({
    where: { id: DEMO_ORG.id },
    select: { brandKit: true },
  });
  if (studio.brandKit === null) {
    await db.organisation.update({
      where: { id: DEMO_ORG.id },
      data: { brandKit: DEMO_BRAND_KIT },
    });
  }
  if (!(await db.contentPlan.count({ where: ORG }))) {
    const plan = {
      goal: "business fibre for market traders",
      startsOn: addDays(SEED_TODAY.toISOString().slice(0, 10), 3),
      days: 14,
      count: 6,
      channels: ["SMS", "WHATSAPP", "EMAIL"] as const,
    };
    await db.contentPlan.create({
      data: {
        goal: plan.goal,
        startsOn: new Date(`${plan.startsOn}T00:00:00Z`),
        days: plan.days,
        channels: [...plan.channels],
        createdById: users.get("admin@compass.zm") ?? null,
        items: {
          create: buildPlan({ ...plan, channels: [...plan.channels] }).map((i) => ({
            position: i.position,
            sendOn: new Date(`${i.sendOn}T00:00:00Z`),
            channel: i.channel,
            moment: i.moment,
            rationale: i.rationale,
            subject: i.subject,
            body: i.body,
          })),
        },
      },
    });
  }

  // The demo's recommendation rules (E12-20). A rule already there is left as it is, so an
  // admin's edits on a shared environment survive a seed without --reset.
  for (const { number, ...rule } of seedRecommendationRules()) {
    await db.recommendationRule.upsert({
      where: { organisationId_number: { ...ORG, number } },
      update: {},
      create: { number, ...rule },
    });
  }

  const accounts = seedAccounts();
  for (const { subscriptions, ownerEmail, ...fields } of accounts) {
    const ownerId = users.get(ownerEmail);
    if (!ownerId) throw new Error(`No seeded user ${ownerEmail}`);

    // Health follows the lifecycle (scoring spec); the roll-up job keeps it current afterwards.
    const healthScore = HEALTH[fields.lifecycle];
    // Account names are not unique in the schema, so match the seeded one by name.
    const existing = await db.account.findFirst({ where: { ...ORG, name: fields.name } });
    const account = existing
      ? await db.account.update({
          where: { id: existing.id },
          data: { ...fields, ownerId, healthScore },
        })
      : await db.account.create({ data: { ...fields, ownerId, healthScore } });

    await db.subscription.deleteMany({ where: { accountId: account.id } });
    await db.subscription.createMany({
      data: subscriptions.map((productCode) => ({
        accountId: account.id,
        productCode,
        annualValue: prices.get(productCode) ?? 0,
        startDate: SUBSCRIPTION_START,
      })),
    });
  }

  // Contract templates (E7-01). Names are not unique in the schema, so match by name: a second
  // run updates the three in place instead of adding three more.
  for (const template of seedContractTemplates()) {
    const existing = await db.contractTemplate.findFirst({
      where: { ...ORG, name: template.name },
    });
    if (existing) {
      await db.contractTemplate.update({
        where: { id: existing.id },
        data: { body: template.body },
      });
    } else {
      await db.contractTemplate.create({ data: template });
    }
  }

  if (process.argv.includes("--minimal")) {
    process.stdout.write(
      `Seeded ${users.size} users, ${products.length} products, ${accounts.length} accounts` +
        ` (minimal${reset ? ", after reset" : ""}).\n`,
    );
    return;
  }
  const started = Date.now();
  const summary = await seedDemo(users, prices);
  const leadCount = (await seedDemoLeads(users)) + (await seedReviewQueue(users));
  const taskCount = await seedDemoTasks(users);
  const campaigns = await seedDemoCampaigns(users);
  const renewals = await seedRenewalsDemo();
  const plans = await seedKeyAccountPlansDemo();
  process.stdout.write(
    `Seeded ${users.size} users, ${products.length} products, ${summary}, ${leadCount} demo leads` +
      `, ${taskCount} tasks, ${campaigns} demo campaigns, ${renewals} renewal demo contracts` +
      `, ${plans} key account plans` +
      `${reset ? " (after reset)" : ""} in ${((Date.now() - started) / 1000).toFixed(1)}s.\n`,
  );
}

/**
 * Demo campaigns, one in each state the Campaigns page shows (prisma/seed-campaigns.ts). Keyed by
 * name: a rerun adds only the missing ones and leaves the rest as people have left them. It only
 * reads the demo contacts and leads, never changes them; the two replies that became leads are
 * new leads of their own.
 */
async function seedDemoCampaigns(users: Map<string, string>): Promise<number> {
  const [contacts, leads, have] = await Promise.all([
    db.contact.findMany({
      where: { ...ORG, email: { not: null } },
      orderBy: { email: "asc" },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        accountId: true,
        account: { select: { name: true } },
      },
    }),
    db.lead.findMany({
      where: { ...ORG, channelRef: { startsWith: "demo-lead-" } },
      orderBy: { channelRef: "asc" },
      select: { id: true, phone: true, status: true },
    }),
    db.campaign.findMany({ where: ORG, select: { name: true } }),
  ]);
  const plan = buildDemoCampaigns({
    today: SEED_TODAY,
    now: new Date(),
    contacts: contacts.map((c) => ({
      id: c.id,
      email: c.email!,
      name: `${c.firstName} ${c.lastName}`.trim(),
      account: c.account.name,
      accountId: c.accountId,
    })),
    leads,
  });
  const named = new Set(have.map((c) => c.name));
  let made = 0;
  for (const c of plan) {
    const author = users.get(c.author);
    if (named.has(c.name) || !author) continue;
    const campaign = await db.campaign.create({
      data: {
        ...ORG,
        name: c.name,
        channel: c.channel,
        audience: c.audience,
        status: c.status,
        sendTime: c.sendTime,
        scheduledAt: c.scheduledAt,
        playKey: c.playKey,
        subject: c.subject,
        body: c.body,
        variants: c.variants ?? Prisma.JsonNull,
        splitSeed: c.variants ? `demo-${c.name}` : null,
        createdById: author,
        testSentAt: c.testSentAt,
        sentAt: c.sentAt,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
      },
      select: { id: true },
    });
    const sends: Prisma.CampaignSendCreateManyInput[] = [];
    for (const { newLead, ...s } of c.sends) {
      const createdLeadId = newLead ? await replyLead(c, { newLead, ...s }, author) : null;
      sends.push({ ...ORG, ...s, campaignId: campaign.id, createdLeadId });
    }
    await db.campaignSend.createMany({ data: sends });
    // Who stopped it, as the app records it: the page reads "Stopped by" from this row.
    if (c.stop) {
      await db.auditLog.create({
        data: {
          ...ORG,
          actorId: users.get(c.stop.by) ?? null,
          entity: "Campaign",
          entityId: campaign.id,
          action: "UPDATE",
          before: { status: c.stop.was },
          after: { status: CampaignStatus.CANCELLED },
          at: c.stop.at,
        },
      });
    }
    made++;
  }
  return made;
}

/** A reply that became a lead: an expansion lead on the contact's account, a deal already when
 * the plan says so and the account has an open one. Keyed by channel + ref, like the demo leads. */
async function replyLead(c: SeedCampaign, s: SeedSend, ownerId: string): Promise<string> {
  const lead = s.newLead!;
  const deal = lead.converted
    ? await db.opportunity.findFirst({
        where: { ...ORG, accountId: lead.accountId, stage: { notIn: [WON_STAGE, LOST_STAGE] } },
        orderBy: { amount: "desc" },
        select: { id: true },
      })
    : null;
  const saved = await db.lead.upsert({
    where: {
      organisationId_channel_channelRef: {
        organisationId: DEMO_ORG.id,
        channel: LeadChannel.EMAIL,
        channelRef: lead.ref,
      },
    },
    create: {
      ...ORG,
      channel: LeadChannel.EMAIL,
      channelRef: lead.ref,
      kind: LeadKind.EXPANSION,
      company: lead.company,
      contactName: lead.contactName,
      email: s.address,
      accountId: lead.accountId,
      ownerId,
      status: deal ? LeadStatus.CONVERTED : LeadStatus.QUALIFIED,
      convertedAccountId: deal ? lead.accountId : null,
      convertedOpportunityId: deal?.id ?? null,
      source: `Reply to the campaign "${c.name}"`,
      notes: lead.note,
      createdAt: s.repliedAt ?? undefined,
      firstTouchAt: s.repliedAt,
    },
    update: {},
    select: { id: true },
  });
  return saved.id;
}

const POINTS: Partial<Record<string, number>> = {
  DC_TOUR: 25,
  DEMO: 20,
  EVENT: 10,
  MEETING: 8,
  EMAIL_IN: 3,
};
const HEALTH: Record<string, number> = {
  ACTIVE: 1,
  ONBOARDING: 0.9,
  PROSPECT: 0.8,
  AT_RISK: 0.5,
  CHURNED: 0.2,
};

const TOUCHED = new Set<string>(["CONTACTED", "QUALIFIED", "CONVERTED", "DISQUALIFIED", "NURTURE"]);

/**
 * A demo lead's fit score and grade, so the leads list's Fit column has something to show
 * before the lead engine scores leads itself (E13-30). One in six is left unscored.
 */
function demoFit(i: number): { fitScore: number; grade: Grade } | null {
  if (i % 6 === 5) return null;
  const fitScore = 28 + ((i * 29) % 70);
  const band = GRADE_THRESHOLDS.find((t) => fitScore >= t.min) ?? GRADE_THRESHOLDS.at(-1)!;
  return { fitScore, grade: band.grade };
}

/**
 * Demo leads, so the Leads page is not empty in a demo. Keyed by channel + channelRef, so a
 * rerun never duplicates them and leaves any a user has since worked on as they are.
 */
async function seedDemoLeads(users: Map<string, string>): Promise<number> {
  for (const [i, l] of seedLeads().entries()) {
    const { ownerEmail, ageDays, ...fields } = l;
    const ownerId = ownerEmail ? (users.get(ownerEmail) ?? null) : null;
    const createdAt = new Date(SEED_TODAY.getTime() - ageDays * 86_400_000 + 9 * 3_600_000);
    // E17-02: a lead someone has worked was first touched 1 to 47 hours after it came in.
    const firstTouchAt = TOUCHED.has(l.status)
      ? new Date(createdAt.getTime() + (((i * 7) % 47) + 1) * 3_600_000)
      : null;
    const fit = demoFit(i);
    await db.lead.upsert({
      where: {
        organisationId_channel_channelRef: {
          organisationId: DEMO_ORG.id,
          channel: l.channel,
          channelRef: l.channelRef,
        },
      },
      create: { ...ORG, ...fields, ownerId, createdAt, firstTouchAt, ...fit },
      update: {},
    });
    // Leads seeded before fit scores existed get theirs; a score already there is kept.
    if (fit) {
      await db.lead.updateMany({
        where: {
          organisationId: DEMO_ORG.id,
          channel: l.channel,
          channelRef: l.channelRef,
          fitScore: null,
        },
        data: fit,
      });
    }
  }
  return seedLeads().length;
}

/**
 * The review queue (E13-08): suggested leads from many sources, each with its evidence, and a
 * few rejected ones. Keyed by channel + channelRef: a rerun adds only the missing ones, so a
 * suggestion a user has since accepted or rejected stays as they left it.
 */
async function seedReviewQueue(users: Map<string, string>): Promise<number> {
  const admin = users.get("admin@compass.zm") ?? null;
  for (const l of seedSuggestedLeads()) {
    const exists = await db.lead.findFirst({
      where: { channel: l.channel, channelRef: l.channelRef },
      select: { id: true },
    });
    if (exists) continue;
    const { ownerEmail, ageDays, evidence, messages, enrichment, ...fields } = l;
    const createdAt = new Date(SEED_TODAY.getTime() - ageDays * 86_400_000 + 8 * 3_600_000);
    const at = createdAt.toISOString();
    await db.lead.create({
      data: {
        ...ORG,
        ...fields,
        ownerId: ownerEmail ? (users.get(ownerEmail) ?? null) : null,
        createdAt,
        ...(l.status === "REJECTED" && {
          reviewedById: admin,
          reviewedAt: new Date(createdAt.getTime() + 86_400_000),
        }),
        enrichment: Object.fromEntries(
          Object.entries(enrichment).map(([field, v]) => [field, { ...v, at }]),
        ),
        evidence: { create: evidence.map((e) => ({ ...e, ...ORG, capturedAt: createdAt })) },
        messages: {
          create: messages.map((m, i) => ({
            ...ORG,
            channel: l.channel,
            direction: m.direction,
            body: m.body,
            externalId: `${l.channelRef}-m${i + 1}`,
            sentAt: new Date(createdAt.getTime() + m.minutesAfter * 60_000),
          })),
        },
        identities: l.phone
          ? {
              create: [
                { ...ORG, kind: l.channel === "WHATSAPP" ? "WHATSAPP" : "PHONE", value: l.phone },
              ],
            }
          : undefined,
      },
    });
  }
  return seedSuggestedLeads().length;
}

/**
 * Demo tasks for the Tasks page (E14-02), due around the seed date on Lusaka's clock. Fixed ids:
 * a rerun adds only the missing ones and leaves a task someone has since ticked off or moved as
 * it is. A rep's task goes on one of their own records; the admin's and a manager's on any.
 */
async function seedDemoTasks(users: Map<string, string>): Promise<number> {
  const [deals, leads, accounts] = await Promise.all([
    db.opportunity.findMany({
      where: { ...ORG, stage: { notIn: ["CLOSED_WON", "CLOSED_LOST"] } },
      select: { id: true, ownerId: true },
      orderBy: { name: "asc" },
    }),
    db.lead.findMany({
      where: { ...ORG, status: { in: ["NEW", "CONTACTED", "QUALIFIED", "NURTURE"] } },
      select: { id: true, ownerId: true },
      orderBy: { company: "asc" },
    }),
    db.account.findMany({
      where: ORG,
      select: { id: true, ownerId: true },
      orderBy: { name: "asc" },
    }),
  ]);
  const records = { deal: deals, lead: leads, account: accounts };
  const roles = new Map(seedUsers().map((u) => [u.email, u.role]));
  // Lusaka is two hours ahead of UTC all year.
  const lusaka = (day: number, time: string) => {
    const [h, m] = time.split(":").map(Number);
    return new Date(SEED_TODAY.getTime() + day * 86_400_000 + (h! - 2) * 3_600_000 + m! * 60_000);
  };
  const now = new Date();
  let added = 0;
  for (const t of seedTasks()) {
    const ownerId = users.get(t.ownerEmail);
    if (!ownerId) throw new Error(`No seeded user ${t.ownerEmail}`);
    const own = records[t.on].filter((r) => r.ownerId === ownerId);
    const pool = own.length || roles.get(t.ownerEmail) === "REP" ? own : records[t.on];
    const record = pool[t.pick % Math.max(pool.length, 1)];
    if (!record) continue;
    const dueAt = lusaka(t.day, t.time);
    const id = `seed_task_${t.key}`;
    await db.task.upsert({
      where: { id },
      update: {},
      create: {
        id,
        kind: t.kind,
        title: t.title,
        note: t.note ?? null,
        dueAt,
        doneAt: t.done ? lusaka(t.done.day, t.done.time) : null,
        // A reminder that has already gone off is not sent again.
        dueNotifiedAt: dueAt < now ? now : null,
        ownerId,
        createdById: t.source ? null : ownerId,
        source: t.source ?? "MANUAL",
        createdAt: new Date(Math.min(dueAt.getTime(), now.getTime()) - 2 * 86_400_000),
        ...(t.on === "deal"
          ? { opportunityId: record.id }
          : t.on === "lead"
            ? { leadId: record.id }
            : { accountId: record.id }),
      },
    });
    added += 1;
  }
  return added;
}

/** Seed v1 (E10-01). Adds the demo once; a second run without --reset leaves it as it is. */
async function seedDemo(users: Map<string, string>, prices: Map<string, number>): Promise<string> {
  const demo = buildDemo();
  const marker = demo.accounts[0]!.name;
  if (await db.account.findFirst({ where: { ...ORG, name: marker }, select: { id: true } })) {
    const total = await db.account.count({ where: ORG });
    return `${total} accounts (demo data already there; use --reset to rebuild it)`;
  }

  // Accounts, with subscriptions; the v0 accounts already exist.
  const accountId = new Map(
    (await db.account.findMany({ where: ORG, select: { id: true, name: true } })).map((a) => [
      a.name,
      a.id,
    ]),
  );
  for (const [index, { subscriptions, usage, ownerEmail, ...fields }] of demo.accounts.entries()) {
    const saved = await db.account.create({
      data: { ...fields, ownerId: users.get(ownerEmail)!, healthScore: HEALTH[fields.lifecycle] },
    });
    accountId.set(saved.name, saved.id);
    await db.subscription.createMany({
      data: subscriptions.map((productCode, productIndex) => ({
        accountId: saved.id,
        productCode,
        annualValue: prices.get(productCode) ?? 0,
        startDate: demoSubscriptionStart(fields.sector, index, productIndex),
        usagePct: usage[productCode] ?? null,
      })),
    });
  }

  // Contacts, three an account; remember them by account and position.
  await db.contact.createMany({
    data: demo.contacts.map(({ account, ...c }) => ({ ...c, accountId: accountId.get(account)! })),
  });
  const contactIds = new Map<string, string[]>();
  for (const c of await db.contact.findMany({
    where: { ...ORG, email: { in: demo.contacts.map((c) => c.email) } },
    select: { id: true, accountId: true, email: true },
  })) {
    contactIds.set(c.accountId, [...(contactIds.get(c.accountId) ?? []), c.id]);
  }
  const byEmail = new Map(demo.contacts.map((c, i) => [c.email, i]));
  for (const [acc, ids] of contactIds) {
    const emails = await db.contact.findMany({
      where: { id: { in: ids } },
      select: { id: true, email: true },
    });
    contactIds.set(
      acc,
      emails
        .sort((a, b) => (byEmail.get(a.email ?? "") ?? 0) - (byEmail.get(b.email ?? "") ?? 0))
        .map((e) => e.id),
    );
  }
  const contactAt = (account: string, i: number | null) =>
    i === null ? null : (contactIds.get(accountId.get(account)!)?.[i] ?? null);

  // Opportunities with their committees.
  const oppId = new Map<string, string>();
  for (const { account, ownerEmail, committee, ...o } of demo.opportunities) {
    const saved = await db.opportunity.create({
      data: {
        ...o,
        accountId: accountId.get(account)!,
        ownerId: users.get(ownerEmail)!,
        committee: {
          create: committee.map((m) => ({
            contactId: contactAt(account, m.contact)!,
            role: m.role,
            engaged: m.engaged,
          })),
        },
        scoreHistory: { create: { score: o.score, grade: o.grade } },
      },
      select: { id: true },
    });
    oppId.set(o.name, saved.id);
    // E17-02: how the deal got where it is, for the funnel.
    await db.stageChange.createMany({
      data: demoStageHistory(o).map((c) => ({ ...c, opportunityId: saved.id })),
    });
  }

  // Deals with a competitor present name one of the seeded competitors (E15-07), in turn.
  const competitors = await db.competitor.findMany({
    where: { ...ORG, active: true },
    select: { id: true },
    orderBy: { name: "asc" },
  });
  if (competitors.length) {
    await db.opportunityCompetitor.createMany({
      data: demo.opportunities
        .filter((o) => o.competitorPresent)
        .map((o, i) => ({
          opportunityId: oppId.get(o.name)!,
          competitorId: competitors[i % competitors.length]!.id,
        })),
    });
  }

  // Engagement events, then each account's engagement score (points in the last 90 days, capped).
  await db.engagementEvent.createMany({
    data: demo.events.map((e) => ({
      accountId: accountId.get(e.account)!,
      opportunityId: e.opportunity ? (oppId.get(e.opportunity) ?? null) : null,
      contactId: contactAt(e.account, e.contact),
      type: e.type,
      title: e.title,
      occurredAt: e.occurredAt,
    })),
  });
  const since = SEED_TODAY.getTime() - 90 * 86_400_000;
  const points = new Map<string, number>();
  for (const e of demo.events) {
    if (e.occurredAt.getTime() < since) continue;
    points.set(e.account, (points.get(e.account) ?? 0) + (POINTS[e.type] ?? 0));
  }
  for (const [name, id] of accountId) {
    await db.account.update({
      where: { id },
      data: { engagementScore: Math.min(100, points.get(name) ?? 0) },
    });
  }

  // Contracts on the master services agreement template, with every merge field filled.
  const template = await db.contractTemplate.findFirstOrThrow({
    where: { ...ORG, name: MSA_TEMPLATE },
  });
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  await db.contract.createMany({
    data: demo.contracts.map((c) => ({
      accountId: accountId.get(c.account)!,
      opportunityId: c.opportunity ? (oppId.get(c.opportunity) ?? null) : null,
      templateId: template.id,
      title: c.title,
      status: c.status,
      annualValue: c.annualValue,
      startDate: c.startDate,
      endDate: c.endDate,
      mergeData: {
        accountName: c.account,
        accountCity: "Lusaka",
        services: "Managed connectivity and colocation",
        annualValue: String(c.annualValue / 100),
        startDate: iso(c.startDate),
        endDate: iso(c.endDate),
        termMonths: "12",
        paymentTerms: "30 days from invoice",
        customerSignatory: "Authorised signatory",
        customerTitle: "Director",
      },
    })),
  });

  // A few unread notifications so the bell has something to show in the demo.
  const notifications = await seedNotifications(users, oppId);

  return (
    `${accountId.size} accounts, ${demo.contacts.length} contacts, ${demo.opportunities.length} deals, ` +
    `${demo.events.length} events, ${demo.contracts.length} contracts, ${notifications} notifications`
  );
}

/**
 * The key accounts page's demo (prisma/seed-key-accounts.ts): account plans on the first four
 * Tier 1 and Tier 2 accounts by name, two with overdue tasks. Adds a plan only where the account
 * has none, so a second run changes nothing and plans people wrote are kept.
 */
async function seedKeyAccountPlansDemo(): Promise<number> {
  const accounts = await db.account.findMany({
    where: { ...ORG, tier: { in: [Tier.TIER1, Tier.TIER2] } },
    orderBy: { name: "asc" },
    take: 4,
    select: { id: true, name: true, accountPlan: { select: { id: true } } },
  });
  let added = 0;
  for (const p of keyAccountPlansDemo(
    accounts.map((a) => a.name),
    SEED_TODAY,
  )) {
    const a = accounts.find((x) => x.name === p.account);
    if (!a || a.accountPlan) continue;
    await db.accountPlan.create({
      data: {
        ...ORG,
        accountId: a.id,
        objectives: p.objectives,
        strategy: p.strategy,
        playbook: p.playbook,
      },
    });
    added += 1;
  }
  return added;
}

/**
 * The renewals page's demo (prisma/seed-renewals.ts): a lapsed contract, renewals in draft, out
 * for signature and signed, and open cases on renewing accounts. Runs on every seed and adds
 * only what is missing (contracts by title, cases by their seed reference), so a demo made
 * before it gets it too and a second run changes nothing.
 */
async function seedRenewalsDemo(): Promise<number> {
  const accounts = await db.account.findMany({
    where: { ...ORG, lifecycle: "ACTIVE" },
    orderBy: { name: "asc" },
    take: 5,
    select: { id: true, name: true },
  });
  const template = await db.contractTemplate.findFirst({
    where: { ...ORG, name: MSA_TEMPLATE },
    select: { id: true },
  });
  if (!template || !accounts.length) return 0;
  const accountId = new Map(accounts.map((a) => [a.name, a.id]));
  const today = SEED_TODAY;
  const ago = (days: number) => new Date(today.getTime() - days * 86_400_000);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const plan = renewalsDemoPlan(
    accounts.map((a) => a.name),
    today,
  );

  let added = 0;
  for (const c of plan.contracts) {
    if (await db.contract.findFirst({ where: { ...ORG, title: c.title }, select: { id: true } })) {
      continue;
    }
    const values = (start: Date, end: Date) => ({
      accountName: c.account,
      accountCity: "Lusaka",
      services: c.title.slice(c.account.length + 3),
      annualValue: String(c.annualValue / 100),
      startDate: iso(start),
      endDate: iso(end),
      termMonths: "12",
      paymentTerms: "30 days from invoice",
      customerSignatory: c.signatory.name,
      customerTitle: c.signatory.title,
    });
    const saved = await db.contract.create({
      data: {
        accountId: accountId.get(c.account)!,
        templateId: template.id,
        title: c.title,
        status: c.status,
        annualValue: c.annualValue,
        startDate: c.startDate,
        endDate: c.endDate,
        renewalNotifiedMark: c.notifiedMark,
        mergeData: values(c.startDate, c.endDate),
      },
      select: { id: true },
    });
    if (c.renewal) {
      const r = c.renewal;
      await db.contract.create({
        data: {
          accountId: accountId.get(c.account)!,
          templateId: template.id,
          renewedFromId: saved.id,
          title: r.title,
          status: r.status,
          annualValue: c.annualValue,
          startDate: r.startDate,
          endDate: r.endDate,
          createdAt: ago(r.madeDaysAgo),
          mergeData: values(r.startDate, r.endDate),
          signers: {
            create: r.signers.map((s, i) => ({
              name: s.name,
              email: s.email,
              order: i + 1,
              token: randomBytes(24).toString("base64url"),
              sentAt: ago(s.sentDaysAgo),
              viewedAt: s.viewedDaysAgo === null ? null : ago(s.viewedDaysAgo),
              signedAt: s.signedDaysAgo === null ? null : ago(s.signedDaysAgo),
              expiresAt: new Date(today.getTime() + 14 * 86_400_000),
            })),
          },
        },
      });
    }
    added += 1;
  }

  for (const k of plan.cases) {
    await db.supportCase.upsert({
      where: {
        organisationId_source_externalRef: { ...ORG, source: "seed", externalRef: k.ref },
      },
      update: {},
      create: {
        accountId: accountId.get(k.account)!,
        subject: k.subject,
        severity: k.severity,
        status: k.status,
        openedAt: ago(k.openedDaysAgo),
        source: "seed",
        externalRef: k.ref,
      },
    });
  }
  return added;
}

/** Bell notifications (the in-app feed): what other people did to the demo users' records. */
async function seedNotifications(
  users: Map<string, string>,
  oppId: Map<string, string>,
): Promise<number> {
  const deals = await db.opportunity.findMany({
    where: { id: { in: [...oppId.values()] }, stage: { notIn: ["CLOSED_WON", "CLOSED_LOST"] } },
    select: { id: true, name: true, ownerId: true, account: { select: { id: true, name: true } } },
    orderBy: { name: "asc" },
  });
  const manager = "Chanda Mwila";
  const at = (hoursAgo: number) =>
    new Date(SEED_TODAY.getTime() + 8 * 3_600_000 - hoursAgo * 3_600_000);
  const rows: Prisma.NotificationCreateManyInput[] = [];
  for (const email of [
    "mutale@compass.zm",
    "bwalya@compass.zm",
    "nkandu@compass.zm",
    "lombe@compass.zm",
  ]) {
    const userId = users.get(email)!;
    const own = deals.filter((d) => d.ownerId === userId);
    const [a, b] = own;
    if (a) {
      rows.push({
        userId,
        kind: "DEAL_STAGE_CHANGED",
        title: `${a.name} moved`,
        body: `${manager} moved it from Discover to Propose.`,
        href: `/pipeline?open=${a.id}`,
        createdAt: at(1),
      });
      rows.push({
        userId,
        kind: "INSIGHT",
        title: `${a.account.name} has gone quiet`,
        body: "No engagement logged in the last 30 days on an open deal.",
        href: `/accounts?open=${a.account.id}`,
        createdAt: at(5),
      });
    }
    if (b) {
      rows.push({
        userId,
        kind: "ACCOUNT_DEAL_CREATED",
        title: `New deal on ${b.account.name}`,
        body: `${manager} opened ${b.name}.`,
        href: `/pipeline?open=${b.id}`,
        createdAt: at(26),
        readAt: at(20),
      });
    }
  }
  // Managers and admins hear when a rep changes a deal.
  const won = deals.find((d) => d.ownerId === users.get("mutale@compass.zm"));
  if (won) {
    for (const email of ["chanda@compass.zm", "admin@compass.zm"]) {
      rows.push({
        userId: users.get(email)!,
        kind: "DEAL_UPDATED",
        title: `${won.name} was edited`,
        body: "Mutale Banda changed the deal's details.",
        href: `/pipeline?open=${won.id}`,
        createdAt: at(2),
      });
    }
  }
  await db.notification.createMany({ data: rows });
  return rows.length;
}

main()
  .catch((error: unknown) => {
    process.stderr.write(`${String(error)}\n`);
    process.exitCode = 1;
  })
  .finally(() => Promise.all([db.$disconnect(), platform.$disconnect()]));
