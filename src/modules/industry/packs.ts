// industry module - the industry packs (E20-03, ADR-007). Data only: what each kind of
// establishment calls things, what it does not need, and the stages and sectors it starts with.
// `b2b` is the default and keeps the words the app always had.

import type { Serves } from "@prisma/client";

import type { FeatureKey, Noun, NounKey, VocabularyOverrides } from "./types";

export type PackStage = { name: string; probability: number };

export type IndustryPack = {
  key: string;
  name: string;
  /** One line for the picker. */
  description: string;
  /** Words in an organisation's own description that suggest this pack (lower case). */
  keywords: readonly string[];
  /** The record-type words; any left out are the B2B ones. */
  nouns: Partial<Record<NounKey, Noun>>;
  /** Labels for the fixed lists that differ from B2B. */
  labels: VocabularyOverrides["labels"];
  /** E21-01: whether it mainly serves organisations, people or both. */
  serves: Serves;
  /** Features this kind of establishment does not use. */
  disabledFeatures: readonly FeatureKey[];
  /** Open stages in order (2 to 8), probabilities rising, then the won and lost names. */
  stages: readonly PackStage[];
  won: string;
  lost: string;
  /** 3 to 12 sector names, most important first. */
  sectors: readonly string[];
};

export const B2B_NOUNS: Record<NounKey, Noun> = {
  account: { one: "Account", many: "Accounts" },
  contact: { one: "Contact", many: "Contacts" },
  lead: { one: "Lead", many: "Leads" },
  deal: { one: "Opportunity", many: "Opportunities" },
  pipeline: { one: "Pipeline", many: "Pipelines" },
  product: { one: "Product", many: "Products" },
  contract: { one: "Contract", many: "Contracts" },
  engagement: { one: "Engagement", many: "Engagements" },
  sector: { one: "Sector", many: "Sectors" },
  /** E21-13: something people come to. */
  event: { one: "Event", many: "Events" },
};

export const DEFAULT_PACK = "b2b";

export const PACKS: readonly IndustryPack[] = [
  {
    key: "b2b",
    name: "B2B sales",
    description: "Companies selling to other organisations: accounts, deals, contracts.",
    keywords: ["b2b", "enterprise", "software", "telecom", "connectivity", "wholesale", "saas"],
    nouns: {},
    labels: {},
    serves: "ORGANISATIONS",
    disabledFeatures: [],
    stages: [
      { name: "Qualify", probability: 0.1 },
      { name: "Discover", probability: 0.25 },
      { name: "Propose", probability: 0.5 },
      { name: "Negotiate", probability: 0.75 },
    ],
    won: "Closed won",
    lost: "Closed lost",
    sectors: [
      "Banking",
      "Mining",
      "Telecoms",
      "Government",
      "NGO",
      "Retail",
      "Energy",
      "Education & health",
    ],
  },
  {
    key: "church",
    name: "Church or faith community",
    description: "Visitors, members and households, with follow-up from first visit to belonging.",
    keywords: [
      "church",
      "ministry",
      "ministries",
      "congregation",
      "parish",
      "mosque",
      "temple",
      "faith",
      "worship",
      "pastor",
      "fellowship",
      "gospel",
      "christian",
    ],
    nouns: {
      sector: { one: "Group", many: "Groups" },
      event: { one: "Gathering", many: "Gatherings" },
      account: { one: "Household", many: "Households" },
      contact: { one: "Member", many: "Members" },
      lead: { one: "Visitor", many: "Visitors" },
      deal: { one: "Journey", many: "Journeys" },
      pipeline: { one: "Follow-up", many: "Follow-ups" },
      product: { one: "Ministry", many: "Ministries" },
      contract: { one: "Agreement", many: "Agreements" },
      engagement: { one: "Touchpoint", many: "Touchpoints" },
    },
    labels: {
      engagementType: {
        DC_TOUR: "Church visit",
        DEMO: "Home visit",
        EVENT: "Service or event",
        MEETING: "Pastoral meeting",
      },
      tier: { TIER1: "Core", TIER2: "Regular", TIER3: "Occasional" },
      lifecycle: {
        PROSPECT: "Visitor",
        ONBOARDING: "New member",
        ACTIVE: "Active",
        AT_RISK: "Drifting",
        CHURNED: "Moved on",
      },
      committeeRole: {
        ECONOMIC_BUYER: "Head of household",
        CHAMPION: "Sponsor",
        TECHNICAL_BUYER: "Ministry leader",
        PROCUREMENT: "Administrator",
        USER: "Member",
        BLOCKER: "Concern",
      },
    },
    serves: "BOTH",
    disabledFeatures: [
      "keyAccounts",
      "buyingCommittee",
      "contracts",
      "quotes",
      "forecast",
      "competitors",
      "recommendations",
    ],
    stages: [
      { name: "First visit", probability: 0.2 },
      { name: "Welcome call", probability: 0.4 },
      { name: "Small group", probability: 0.6 },
      { name: "Membership class", probability: 0.8 },
    ],
    won: "Became a member",
    lost: "Moved on",
    sectors: ["Families", "Youth", "Young adults", "Seniors", "Community outreach"],
  },
  {
    key: "school",
    name: "School or college",
    description: "Enquiries, campus tours and admissions, from first contact to enrolled.",
    keywords: [
      "school",
      "college",
      "academy",
      "university",
      "pupil",
      "student",
      "admission",
      "enrol",
      "tuition",
      "education",
      "nursery",
    ],
    nouns: {
      sector: { one: "Section", many: "Sections" },
      account: { one: "Family", many: "Families" },
      contact: { one: "Parent", many: "Parents" },
      lead: { one: "Enquiry", many: "Enquiries" },
      deal: { one: "Admission", many: "Admissions" },
      pipeline: { one: "Admissions", many: "Admissions" },
      product: { one: "Programme", many: "Programmes" },
      contract: { one: "Enrolment agreement", many: "Enrolment agreements" },
      engagement: { one: "Activity", many: "Activities" },
    },
    labels: {
      engagementType: {
        DC_TOUR: "Campus tour",
        DEMO: "Open day",
        EVENT: "School event",
      },
      lifecycle: {
        PROSPECT: "Applicant",
        ONBOARDING: "Enrolling",
        ACTIVE: "Enrolled",
        AT_RISK: "At risk",
        CHURNED: "Withdrawn",
      },
    },
    serves: "BOTH",
    disabledFeatures: [
      "keyAccounts",
      "buyingCommittee",
      "quotes",
      "competitors",
      "recommendations",
    ],
    stages: [
      { name: "Enquiry", probability: 0.1 },
      { name: "Campus tour", probability: 0.3 },
      { name: "Application", probability: 0.5 },
      { name: "Assessment", probability: 0.7 },
      { name: "Offer made", probability: 0.9 },
    ],
    won: "Enrolled",
    lost: "Not enrolled",
    sectors: ["Early years", "Primary", "Secondary", "Boarding", "Adult learning"],
  },
  {
    key: "ngo",
    name: "NGO or charity",
    description: "Donors and partners, funding from first conversation to grant awarded.",
    keywords: [
      "ngo",
      "charity",
      "non-profit",
      "nonprofit",
      "foundation",
      "donor",
      "grant",
      "fundrais",
      "humanitarian",
      "relief",
    ],
    nouns: {
      sector: { one: "Funder type", many: "Funder types" },
      account: { one: "Donor", many: "Donors" },
      contact: { one: "Contact", many: "Contacts" },
      lead: { one: "Prospect", many: "Prospects" },
      deal: { one: "Grant", many: "Grants" },
      pipeline: { one: "Funding", many: "Funding" },
      product: { one: "Programme", many: "Programmes" },
      contract: { one: "Grant agreement", many: "Grant agreements" },
      engagement: { one: "Engagement", many: "Engagements" },
    },
    labels: {
      engagementType: { DC_TOUR: "Field visit", DEMO: "Presentation" },
      lifecycle: {
        PROSPECT: "Prospect",
        ONBOARDING: "New donor",
        ACTIVE: "Active donor",
        AT_RISK: "Lapsing",
        CHURNED: "Lapsed",
      },
      committeeRole: {
        ECONOMIC_BUYER: "Decision maker",
        TECHNICAL_BUYER: "Programme officer",
        PROCUREMENT: "Grants manager",
      },
    },
    serves: "ORGANISATIONS",
    disabledFeatures: ["quotes", "competitors", "recommendations"],
    stages: [
      { name: "Identified", probability: 0.1 },
      { name: "Concept note", probability: 0.3 },
      { name: "Proposal", probability: 0.5 },
      { name: "Due diligence", probability: 0.75 },
    ],
    won: "Awarded",
    lost: "Declined",
    sectors: ["Foundations", "Government", "Corporate", "Multilateral", "Individual givers"],
  },
  {
    key: "clinic",
    name: "Clinic or health practice",
    description: "Patients and their care, from enquiry to an agreed treatment plan.",
    keywords: [
      "clinic",
      "hospital",
      "health",
      "medical",
      "patient",
      "dental",
      "pharmacy",
      "physio",
      "doctor",
      "care home",
    ],
    nouns: {
      sector: { one: "Service", many: "Services" },
      event: { one: "Session", many: "Sessions" },
      account: { one: "Patient", many: "Patients" },
      contact: { one: "Family contact", many: "Family contacts" },
      lead: { one: "Enquiry", many: "Enquiries" },
      deal: { one: "Care plan", many: "Care plans" },
      pipeline: { one: "Care", many: "Care" },
      product: { one: "Service", many: "Services" },
      contract: { one: "Agreement", many: "Agreements" },
      engagement: { one: "Appointment", many: "Appointments" },
    },
    labels: {
      engagementType: {
        DC_TOUR: "Facility visit",
        DEMO: "Consultation",
        EVENT: "Health event",
        MEETING: "Appointment",
      },
      lifecycle: {
        PROSPECT: "Enquirer",
        ONBOARDING: "New patient",
        ACTIVE: "Active",
        AT_RISK: "Overdue",
        CHURNED: "Inactive",
      },
    },
    serves: "PEOPLE",
    disabledFeatures: [
      "keyAccounts",
      "buyingCommittee",
      "forecast",
      "competitors",
      "recommendations",
    ],
    stages: [
      { name: "Enquiry", probability: 0.1 },
      { name: "Consultation booked", probability: 0.4 },
      { name: "Assessed", probability: 0.6 },
      { name: "Plan agreed", probability: 0.85 },
    ],
    won: "In care",
    lost: "Did not proceed",
    sectors: ["General practice", "Dental", "Maternity", "Specialist care", "Corporate wellness"],
  },
  {
    key: "real-estate",
    name: "Real estate",
    description: "Buyers, sellers and tenants, from enquiry and viewing to a signed deal.",
    keywords: [
      "real estate",
      "property",
      "properties",
      "estate agent",
      "realtor",
      "letting",
      "rental",
    ],
    nouns: {
      sector: { one: "Market", many: "Markets" },
      account: { one: "Client", many: "Clients" },
      deal: { one: "Deal", many: "Deals" },
      product: { one: "Property", many: "Properties" },
      contract: { one: "Agreement", many: "Agreements" },
    },
    labels: {
      engagementType: { DC_TOUR: "Property viewing", DEMO: "Valuation" },
    },
    serves: "BOTH",
    disabledFeatures: ["keyAccounts", "buyingCommittee", "competitors"],
    stages: [
      { name: "Enquiry", probability: 0.1 },
      { name: "Viewing", probability: 0.3 },
      { name: "Offer", probability: 0.55 },
      { name: "Negotiation", probability: 0.75 },
    ],
    won: "Sold or let",
    lost: "Fell through",
    sectors: ["Residential sales", "Rentals", "Commercial", "Land"],
  },
  {
    key: "services",
    name: "Professional services",
    description: "Firms selling their expertise: clients, projects and engagement letters.",
    keywords: [
      "consult",
      "law firm",
      "legal",
      "accounting",
      "audit",
      "agency",
      "advisory",
      "architect",
    ],
    nouns: {
      account: { one: "Client", many: "Clients" },
      deal: { one: "Project", many: "Projects" },
      product: { one: "Service", many: "Services" },
      contract: { one: "Engagement letter", many: "Engagement letters" },
    },
    labels: {
      engagementType: { DC_TOUR: "Office visit", DEMO: "Pitch" },
    },
    serves: "ORGANISATIONS",
    disabledFeatures: ["competitors"],
    stages: [
      { name: "Enquiry", probability: 0.1 },
      { name: "Scoping", probability: 0.3 },
      { name: "Proposal", probability: 0.5 },
      { name: "Negotiation", probability: 0.75 },
    ],
    won: "Won",
    lost: "Lost",
    sectors: ["Banking", "Government", "NGO", "Retail", "Mining", "Energy"],
  },
  {
    key: "custom",
    name: "Something else",
    description: "Any other establishment: Brutus or you choose its words and features.",
    keywords: [],
    nouns: {
      account: { one: "Organisation", many: "Organisations" },
      contact: { one: "Person", many: "People" },
      lead: { one: "Enquiry", many: "Enquiries" },
      deal: { one: "Opportunity", many: "Opportunities" },
      pipeline: { one: "Journey", many: "Journeys" },
      product: { one: "Offering", many: "Offerings" },
      contract: { one: "Agreement", many: "Agreements" },
      engagement: { one: "Interaction", many: "Interactions" },
      sector: { one: "Category", many: "Categories" },
    },
    labels: {},
    serves: "BOTH",
    disabledFeatures: [],
    stages: [
      { name: "New", probability: 0.1 },
      { name: "In conversation", probability: 0.3 },
      { name: "Agreed in principle", probability: 0.6 },
      { name: "Finalising", probability: 0.85 },
    ],
    won: "Done",
    lost: "Did not go ahead",
    sectors: ["General", "Community", "Business", "Government"],
  },
];
