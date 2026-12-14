// industry module - what each pack brings beyond its words (E22-06, ADR-010). Data only.
//
// A pack's kit is the working setup of that kind of establishment: the records it keeps that the
// CRM does not have (policies, plots, shipments), the extra fields on the built-in records, a
// second pipeline where its work has one, and automations, message templates and reports written
// in its own words. Nothing here is applied on its own: an admin picks the parts in Settings,
// Industry & wording, and every part is created through its own module's audited write.
//
// Sized for the Starter plan: at most 3 record types, 1 extra pipeline and 10 custom fields.

import { CustomFieldEntity, CustomFieldType, TemplateChannel } from "@prisma/client";

import type { StarterRule } from "@/modules/automation/service";
import { LOST_STAGE, WON_STAGE } from "@/modules/pipeline/types";
import type { LinkKey } from "@/modules/recordtypes/types";
import type { ReportDefinition } from "@/modules/reports/types";
import type { StarterTemplate } from "@/modules/templates/service";

import type { PackStage } from "./packs";

export type KitField = {
  label: string;
  type: CustomFieldType;
  options?: string[];
  required?: boolean;
};

export type KitRecordType = {
  nameOne: string;
  nameMany: string;
  links: LinkKey[];
  fields: KitField[];
};

export type KitCustomField = KitField & { entity: CustomFieldEntity };

export type KitPipeline = {
  name: string;
  /** Open stages in order, probabilities rising. */
  stages: PackStage[];
  /** What won and lost are called on this pipeline. */
  won: string;
  lost: string;
};

export type KitReport = { name: string; definition: ReportDefinition };

export type PackKit = {
  recordTypes: KitRecordType[];
  customFields: KitCustomField[];
  pipelines: KitPipeline[];
  /** Added switched off, like the starter rules. */
  rules: StarterRule[];
  templates: StarterTemplate[];
  /** Saved for the admin who applies the kit and shared with the organisation. */
  reports: KitReport[];
};

/** The parts of a kit, in the order Settings lists them. */
export const KIT_PARTS = [
  "recordTypes",
  "customFields",
  "pipelines",
  "rules",
  "templates",
  "reports",
] as const;
export type KitPart = (typeof KIT_PARTS)[number];

export const KIT_PART_LABEL: Record<KitPart, { one: string; many: string }> = {
  recordTypes: { one: "record type", many: "record types" },
  customFields: { one: "custom field", many: "custom fields" },
  pipelines: { one: "pipeline", many: "pipelines" },
  rules: { one: "automation", many: "automations" },
  templates: { one: "message template", many: "message templates" },
  reports: { one: "report", many: "reports" },
};

// ---------- Short ways to write a kit ----------

const text = (label: string, required = false): KitField => ({
  label,
  type: CustomFieldType.TEXT,
  required,
});
const num = (label: string): KitField => ({ label, type: CustomFieldType.NUMBER });
const date = (label: string): KitField => ({ label, type: CustomFieldType.DATE });
const yes = (label: string): KitField => ({ label, type: CustomFieldType.BOOLEAN });
const pick = (label: string, ...options: string[]): KitField => ({
  label,
  type: CustomFieldType.SELECT,
  options,
});
const on = (entity: CustomFieldEntity, field: KitField): KitCustomField => ({ ...field, entity });
const { LEAD, ACCOUNT, CONTACT, OPPORTUNITY } = CustomFieldEntity;

const task = (
  name: string,
  trigger: StarterRule["trigger"],
  title: string,
  due: number,
  days?: number,
): StarterRule => ({
  name,
  trigger,
  conditions: days === undefined ? {} : { days },
  actions: [{ type: "CREATE_TASK", title, dueInDays: due }],
});
const tell = (
  name: string,
  trigger: StarterRule["trigger"],
  message: string,
  days?: number,
): StarterRule => ({
  name,
  trigger,
  conditions: days === undefined ? {} : { days },
  actions: [{ type: "NOTIFY", who: "OWNER", message }],
});

const sms = (name: string, body: string): StarterTemplate => ({
  name,
  channel: TemplateChannel.SMS,
  subject: null,
  body,
});
const email = (name: string, subject: string, body: string): StarterTemplate => ({
  name,
  channel: TemplateChannel.EMAIL,
  subject,
  body,
});

/** Open deals by stage, as a bar chart: the first report of every kit, in the pack's words. */
const openByStage = (name: string): KitReport => ({
  name,
  definition: {
    source: "deals",
    columns: ["name", "account", "stage", "amount", "closeDate"],
    filters: [
      { field: "stage", op: "not", value: WON_STAGE },
      { field: "stage", op: "not", value: LOST_STAGE },
    ],
    groupBy: "stage",
    measure: { fn: "sum", field: "amount" },
    view: "bar",
    pinned: true,
  },
});
const wonByMonth = (name: string): KitReport => ({
  name,
  definition: {
    source: "deals",
    columns: ["name", "account", "amount", "closeDate", "owner"],
    filters: [{ field: "stage", op: "is", value: WON_STAGE }],
    groupBy: "closeDate",
    measure: { fn: "sum", field: "amount" },
    view: "line",
    pinned: false,
  },
});
const wonBySector = (name: string): KitReport => ({
  name,
  definition: {
    source: "deals",
    columns: ["name", "account", "sector", "amount", "closeDate"],
    filters: [{ field: "stage", op: "is", value: WON_STAGE }],
    groupBy: "sector",
    measure: { fn: "sum", field: "amount" },
    view: "bar",
    pinned: false,
  },
});
const leadsBySource = (name: string): KitReport => ({
  name,
  definition: {
    source: "leads",
    columns: ["company", "contactName", "status", "channel", "createdAt"],
    filters: [],
    groupBy: "channel",
    measure: { fn: "count", field: null },
    view: "bar",
    pinned: false,
  },
});
const accountsByLifecycle = (name: string): KitReport => ({
  name,
  definition: {
    source: "accounts",
    columns: ["name", "sector", "lifecycle", "owner"],
    filters: [],
    groupBy: "lifecycle",
    measure: { fn: "count", field: null },
    view: "bar",
    pinned: false,
  },
});

const SIGN_OFF = "{{owner_name}}";

export const EMPTY_KIT: PackKit = {
  recordTypes: [],
  customFields: [],
  pipelines: [],
  rules: [],
  templates: [],
  reports: [],
};

export const KITS: Readonly<Record<string, PackKit>> = {
  b2b: {
    recordTypes: [
      {
        nameOne: "Site",
        nameMany: "Sites",
        links: ["account", "deal"],
        fields: [
          text("Address"),
          text("Town"),
          pick("Status", "Planned", "Live", "Decommissioned"),
          date("Go-live date"),
        ],
      },
    ],
    customFields: [
      on(ACCOUNT, num("Number of sites")),
      on(OPPORTUNITY, pick("Contract term", "12 months", "24 months", "36 months")),
    ],
    pipelines: [
      {
        name: "Renewals",
        stages: [
          { name: "Renewal due", probability: 0.5 },
          { name: "In discussion", probability: 0.65 },
          { name: "Terms agreed", probability: 0.9 },
        ],
        won: "Renewed",
        lost: "Not renewed",
      },
    ],
    rules: [
      task(
        "Renewal in 90 days: open the conversation",
        "RENEWAL_DUE",
        "Book the renewal review",
        7,
        90,
      ),
      tell(
        "Deal quiet for 10 days: tell the owner",
        "DEAL_IDLE",
        "This opportunity has had no activity for 10 days. Plan the next step.",
        10,
      ),
    ],
    templates: [
      email(
        "Email: renewal review",
        "Your {{product}} renewal on {{renewal_date}}",
        `Hello {{contact_first_name}},\n\nThe {{product}} service for {{company}} renews on {{renewal_date}}. I would like to review how it has served you and what should change before then.\n\nCould we speak for 20 minutes this week?\n\nKind regards,\n${SIGN_OFF}`,
      ),
      sms(
        "SMS: site visit confirmed",
        `Hi {{contact_first_name}}, confirming our site visit for {{company}}. Details here: {{meeting_link}}. ${SIGN_OFF}`,
      ),
    ],
    reports: [openByStage("Open opportunities by stage"), wonBySector("Won value by sector")],
  },

  church: {
    recordTypes: [
      {
        nameOne: "Small group",
        nameMany: "Small groups",
        links: ["account", "contact"],
        fields: [
          text("Leader"),
          pick(
            "Meets on",
            "Monday",
            "Tuesday",
            "Wednesday",
            "Thursday",
            "Friday",
            "Saturday",
            "Sunday",
          ),
          text("Where it meets"),
          yes("Open to new members"),
        ],
      },
      {
        nameOne: "Pastoral visit",
        nameMany: "Pastoral visits",
        links: ["account", "contact"],
        fields: [
          date("Visit date"),
          pick("Reason", "New visitor", "Illness", "Bereavement", "Celebration", "Check-in"),
          text("Visited by"),
          yes("Follow-up needed"),
        ],
      },
    ],
    customFields: [
      on(CONTACT, date("Date joined")),
      on(CONTACT, yes("Baptised")),
      on(LEAD, pick("How they found us", "Invited by a member", "Walked in", "Online", "Event")),
    ],
    pipelines: [],
    rules: [
      task("New visitor: welcome within two days", "LEAD_CREATED", "Welcome the new visitor", 2),
      tell(
        "Journey quiet for 21 days: tell the owner",
        "DEAL_IDLE",
        "No contact for three weeks. A call or a visit would help.",
        21,
      ),
    ],
    templates: [
      sms(
        "SMS: thank you for visiting",
        `Hi {{contact_first_name}}, thank you for joining us on Sunday. It was good to have you. If you have any questions, reply to this message. ${SIGN_OFF}`,
      ),
      sms(
        "SMS: small group invitation",
        `Hi {{contact_first_name}}, we have a small group meeting near you this week and you would be very welcome. Shall I send the details? ${SIGN_OFF}`,
      ),
    ],
    reports: [openByStage("Journeys by stage"), leadsBySource("Visitors by how they came")],
  },

  school: {
    recordTypes: [
      {
        nameOne: "Student",
        nameMany: "Students",
        links: ["account", "contact", "deal"],
        fields: [
          text("Grade or year"),
          date("Date of birth"),
          pick("Status", "Applicant", "Enrolled", "Graduated", "Withdrawn"),
          yes("Boarding"),
          text("Previous school"),
        ],
      },
      {
        nameOne: "Fee plan",
        nameMany: "Fee plans",
        links: ["account"],
        fields: [
          pick("Paid", "Per term", "Per year", "Monthly"),
          num("Amount per period"),
          date("Next payment due"),
          yes("Bursary or scholarship"),
        ],
      },
    ],
    customFields: [
      on(LEAD, text("Grade applying for")),
      on(LEAD, pick("Intake", "January", "May", "September")),
      on(ACCOUNT, num("Children at the school")),
    ],
    pipelines: [],
    rules: [
      task(
        "New enquiry: call the parent within a day",
        "LEAD_CREATED",
        "Call the parent about the enquiry",
        1,
      ),
      tell(
        "Admission quiet for 7 days: tell the owner",
        "DEAL_IDLE",
        "This admission has had no contact for a week. Check in with the family.",
        7,
      ),
    ],
    templates: [
      sms(
        "SMS: campus tour invitation",
        `Hello {{contact_first_name}}, thank you for your enquiry. We would be glad to show you the school. Pick a time for a tour here: {{meeting_link}}. ${SIGN_OFF}`,
      ),
      email(
        "Email: application received",
        "We have received your application",
        `Dear {{contact_first_name}},\n\nThank you for applying. We have everything we need for now and will write to you about the assessment date.\n\nIf anything changes, reply to this email.\n\nKind regards,\n${SIGN_OFF}`,
      ),
    ],
    reports: [openByStage("Admissions by stage"), leadsBySource("Enquiries by source")],
  },

  ngo: {
    recordTypes: [
      {
        nameOne: "Project",
        nameMany: "Projects",
        links: ["account", "deal"],
        fields: [
          text("Location"),
          date("Start date"),
          date("End date"),
          pick("Status", "Planned", "Running", "Completed", "On hold"),
          num("People reached"),
        ],
      },
      {
        nameOne: "Donor report",
        nameMany: "Donor reports",
        links: ["account", "deal"],
        fields: [
          date("Due date"),
          pick("Type", "Narrative", "Financial", "Final"),
          pick("Status", "Not started", "Drafting", "Submitted", "Accepted"),
        ],
      },
    ],
    customFields: [
      on(ACCOUNT, pick("Funder kind", "Foundation", "Government", "Corporate", "Individual")),
      on(OPPORTUNITY, yes("Restricted funds")),
      on(OPPORTUNITY, date("Proposal deadline")),
    ],
    pipelines: [],
    rules: [
      tell(
        "Grant quiet for 21 days: tell the owner",
        "DEAL_IDLE",
        "This grant has had no contact for three weeks. Send the funder an update.",
        21,
      ),
      task(
        "Agreement signed: plan the first report",
        "CONTRACT_SIGNED",
        "Set the reporting dates with the funder",
        7,
      ),
    ],
    templates: [
      email(
        "Email: thank you for your support",
        "Thank you from all of us",
        `Dear {{contact_first_name}},\n\nThank you for the support {{company}} has given. It makes the work possible, and I will keep you updated on what it achieves.\n\nWith gratitude,\n${SIGN_OFF}`,
      ),
      email(
        "Email: programme update",
        "An update on the programme",
        `Dear {{contact_first_name}},\n\nHere is a short update on the programme {{company}} supports. I would be glad to walk you through it on a call.\n\nKind regards,\n${SIGN_OFF}`,
      ),
    ],
    reports: [openByStage("Funding by stage"), wonByMonth("Grants awarded by month")],
  },

  clinic: {
    recordTypes: [
      {
        nameOne: "Treatment plan",
        nameMany: "Treatment plans",
        links: ["account", "contact"],
        fields: [
          text("Treatment"),
          date("Start date"),
          date("Next review"),
          pick("Status", "Proposed", "Under way", "Completed", "Stopped"),
        ],
      },
      {
        nameOne: "Referral",
        nameMany: "Referrals",
        links: ["account", "contact"],
        fields: [
          text("Referred by"),
          text("Referred to"),
          date("Referral date"),
          pick("Status", "Received", "Booked", "Seen", "Closed"),
        ],
      },
    ],
    customFields: [
      on(CONTACT, text("Medical aid or insurer")),
      on(CONTACT, text("Member number")),
      on(LEAD, pick("Wants to be seen", "This week", "This month", "No hurry")),
    ],
    pipelines: [],
    rules: [
      task("New enquiry: call back the same day", "LEAD_CREATED", "Call the patient back", 0),
      tell(
        "A message came in: tell the owner",
        "MESSAGE_RECEIVED",
        "A patient has replied. Answer today.",
      ),
    ],
    templates: [
      sms(
        "SMS: appointment reminder",
        `Hello {{contact_first_name}}, a reminder of your appointment with us. If you need another time, pick one here: {{meeting_link}}. ${SIGN_OFF}`,
      ),
      sms(
        "SMS: time for a check-up",
        `Hello {{contact_first_name}}, it has been a while since your last visit. Would you like to book a check-up? {{meeting_link}} ${SIGN_OFF}`,
      ),
    ],
    reports: [leadsBySource("Enquiries by source"), accountsByLifecycle("Patients by status")],
  },

  "real-estate": {
    recordTypes: [
      {
        nameOne: "Listing",
        nameMany: "Listings",
        links: ["account", "deal"],
        fields: [
          text("Address", true),
          pick("Kind", "House", "Flat", "Plot", "Office", "Shop", "Warehouse"),
          pick("For", "Sale", "Rent"),
          num("Asking price"),
          num("Bedrooms"),
          pick("Status", "Available", "Under offer", "Sold", "Let", "Withdrawn"),
        ],
      },
      {
        nameOne: "Viewing",
        nameMany: "Viewings",
        links: ["account", "contact", "deal"],
        fields: [
          date("Viewing date"),
          text("Property viewed"),
          pick("Outcome", "Interested", "Wants another look", "Not interested"),
        ],
      },
    ],
    customFields: [
      on(LEAD, pick("Looking to", "Buy", "Rent", "Sell", "Let out")),
      on(LEAD, num("Budget")),
      on(ACCOUNT, text("Preferred areas")),
    ],
    pipelines: [
      {
        name: "Lettings",
        stages: [
          { name: "Enquiry", probability: 0.15 },
          { name: "Viewing", probability: 0.4 },
          { name: "Application", probability: 0.7 },
          { name: "Lease sent", probability: 0.9 },
        ],
        won: "Let",
        lost: "Fell through",
      },
    ],
    rules: [
      task("New enquiry: call within the hour", "LEAD_CREATED", "Call the new enquiry", 0),
      tell(
        "Deal quiet for 5 days: tell the owner",
        "DEAL_IDLE",
        "No contact for five days. Check whether the client is still looking.",
        5,
      ),
    ],
    templates: [
      sms(
        "SMS: viewing confirmed",
        `Hi {{contact_first_name}}, your viewing is confirmed. Details and directions: {{meeting_link}}. ${SIGN_OFF}`,
      ),
      sms(
        "SMS: after the viewing",
        `Hi {{contact_first_name}}, thank you for viewing the property today. What did you think? Happy to show you others like it. ${SIGN_OFF}`,
      ),
    ],
    reports: [openByStage("Open deals by stage"), wonByMonth("Sold or let by month")],
  },

  services: {
    recordTypes: [
      {
        nameOne: "Project",
        nameMany: "Projects",
        links: ["account", "deal"],
        fields: [
          date("Start date"),
          date("Due date"),
          pick("Status", "Not started", "Under way", "Waiting on client", "Delivered"),
          text("Lead consultant"),
        ],
      },
      {
        nameOne: "Retainer",
        nameMany: "Retainers",
        links: ["account"],
        fields: [
          num("Monthly fee"),
          num("Hours per month"),
          date("Renews on"),
          pick("Status", "Active", "Paused", "Ended"),
        ],
      },
    ],
    customFields: [
      on(OPPORTUNITY, pick("Billing", "Fixed fee", "Time and materials", "Retainer")),
      on(ACCOUNT, text("Referred by")),
    ],
    pipelines: [],
    rules: [
      tell(
        "Deal quiet for 10 days: tell the owner",
        "DEAL_IDLE",
        "No contact for 10 days. Follow up on the proposal.",
        10,
      ),
      task("Contract signed: book the kick-off", "CONTRACT_SIGNED", "Book the kick-off meeting", 3),
    ],
    templates: [
      email(
        "Email: proposal sent",
        "Your proposal from us",
        `Hello {{contact_first_name}},\n\nI have sent the proposal for {{company}}: {{deal_name}}, at {{deal_amount}}.\n\nI can walk you through it whenever suits you: {{meeting_link}}\n\nKind regards,\n${SIGN_OFF}`,
      ),
      email(
        "Email: kick-off",
        "Getting started",
        `Hello {{contact_first_name}},\n\nThank you for choosing us. To get started, please pick a time for the kick-off meeting: {{meeting_link}}\n\nKind regards,\n${SIGN_OFF}`,
      ),
    ],
    reports: [openByStage("Open work by stage"), wonByMonth("Won work by month")],
  },

  finance: {
    recordTypes: [
      {
        nameOne: "Facility",
        nameMany: "Facilities",
        links: ["account", "contact", "deal"],
        fields: [
          pick(
            "Kind",
            "Term loan",
            "Overdraft",
            "Asset finance",
            "Trade finance",
            "Salary advance",
          ),
          num("Amount approved"),
          num("Interest rate (%)"),
          num("Term (months)"),
          date("Maturity date"),
          pick("Status", "Performing", "In arrears", "Restructured", "Settled", "Written off"),
        ],
      },
      {
        nameOne: "Security",
        nameMany: "Securities",
        links: ["account", "deal"],
        fields: [
          pick("Kind", "Title deed", "Vehicle", "Equipment", "Guarantee", "Cash cover"),
          num("Valued at"),
          date("Valuation date"),
          yes("Documents held"),
        ],
      },
      {
        nameOne: "KYC check",
        nameMany: "KYC checks",
        links: ["account", "contact"],
        fields: [
          pick("Risk rating", "Low", "Medium", "High"),
          date("Checked on"),
          date("Next review"),
          yes("Identity verified"),
          yes("Source of funds confirmed"),
        ],
      },
    ],
    customFields: [
      on(
        LEAD,
        pick("Purpose", "Working capital", "Equipment", "Property", "Personal", "School fees"),
      ),
      on(LEAD, num("Amount requested")),
      on(ACCOUNT, pick("Customer kind", "Individual", "Sole trader", "Company", "Co-operative")),
      on(OPPORTUNITY, num("Term requested (months)")),
    ],
    pipelines: [
      {
        name: "Recoveries",
        stages: [
          { name: "Payment missed", probability: 0.6 },
          { name: "Contacted", probability: 0.7 },
          { name: "Promise to pay", probability: 0.85 },
        ],
        won: "Recovered",
        lost: "Written off",
      },
    ],
    rules: [
      task(
        "New enquiry: call within a day",
        "LEAD_CREATED",
        "Call the applicant and list the documents needed",
        1,
      ),
      tell(
        "Application quiet for 5 days: tell the owner",
        "DEAL_IDLE",
        "This application has not moved for five days. Check what is outstanding.",
        5,
      ),
      task(
        "Agreement signed: prepare disbursement",
        "CONTRACT_SIGNED",
        "Confirm conditions are met and disburse",
        2,
      ),
    ],
    templates: [
      sms(
        "SMS: documents needed",
        `Hello {{contact_first_name}}, thank you for applying. To continue we need your ID, proof of address and three months of statements. Reply here if you need help. ${SIGN_OFF}`,
      ),
      sms(
        "SMS: application approved",
        `Hello {{contact_first_name}}, good news: your application for {{deal_amount}} is approved. I will call you to sign the agreement. ${SIGN_OFF}`,
      ),
      email(
        "Email: annual review",
        "Your annual review",
        `Dear {{contact_first_name}},\n\nIt is time for the annual review of the facilities {{company}} holds with us. Please pick a time that suits you: {{meeting_link}}\n\nKind regards,\n${SIGN_OFF}`,
      ),
    ],
    reports: [
      openByStage("Applications by stage"),
      wonByMonth("Disbursed by month"),
      wonBySector("Disbursed by segment"),
    ],
  },

  insurance: {
    recordTypes: [
      {
        nameOne: "Policy",
        nameMany: "Policies",
        links: ["account", "contact", "deal"],
        fields: [
          text("Policy number", true),
          pick("Class", "Motor", "Property", "Life", "Health", "Liability", "Agriculture"),
          text("Underwriter"),
          num("Annual premium"),
          num("Sum insured"),
          date("Start date"),
          date("Renewal date"),
          pick("Status", "Active", "Lapsed", "Cancelled"),
        ],
      },
      {
        nameOne: "Claim",
        nameMany: "Claims",
        links: ["account", "contact"],
        fields: [
          text("Claim number"),
          text("Policy number"),
          date("Date of loss"),
          num("Amount claimed"),
          num("Amount paid"),
          pick("Status", "Reported", "Being assessed", "Approved", "Paid", "Declined"),
        ],
      },
    ],
    customFields: [
      on(LEAD, pick("Cover wanted", "Motor", "Property", "Life", "Health", "Business")),
      on(ACCOUNT, pick("Client kind", "Individual", "Family", "Business", "Scheme")),
      on(OPPORTUNITY, num("Sum insured")),
    ],
    pipelines: [
      {
        name: "Renewals",
        stages: [
          { name: "Renewal notice sent", probability: 0.6 },
          { name: "Terms reviewed", probability: 0.75 },
          { name: "Premium agreed", probability: 0.9 },
        ],
        won: "Renewed",
        lost: "Lapsed",
      },
    ],
    rules: [
      task(
        "New enquiry: quote within a day",
        "LEAD_CREATED",
        "Collect the details and send a quote",
        1,
      ),
      task(
        "Renewal in 45 days: send the notice",
        "RENEWAL_DUE",
        "Send the renewal notice and review the cover",
        5,
        45,
      ),
      tell(
        "Proposal quiet for 7 days: tell the owner",
        "DEAL_IDLE",
        "The client has not answered the quote for a week. Call them.",
        7,
      ),
    ],
    templates: [
      sms(
        "SMS: your quote",
        `Hello {{contact_first_name}}, your {{product}} quote is ready: {{deal_amount}} a year. Shall I go ahead and place you on cover? ${SIGN_OFF}`,
      ),
      sms(
        "SMS: renewal reminder",
        `Hello {{contact_first_name}}, your {{product}} cover renews on {{renewal_date}}. Reply YES to renew on the same terms, or call me to review it. ${SIGN_OFF}`,
      ),
      email(
        "Email: claim received",
        "We have received your claim",
        `Dear {{contact_first_name}},\n\nWe have received your claim and passed it to the assessor. I will keep you updated at each step and tell you if any document is missing.\n\nKind regards,\n${SIGN_OFF}`,
      ),
    ],
    reports: [
      openByStage("Proposals by stage"),
      wonBySector("Premium written by line of business"),
      leadsBySource("Enquiries by source"),
    ],
  },

  retail: {
    recordTypes: [
      {
        nameOne: "Outlet",
        nameMany: "Outlets",
        links: ["account"],
        fields: [
          text("Town"),
          text("Address"),
          pick("Kind", "Shop", "Supermarket", "Kiosk", "Wholesaler", "Online"),
          pick("Visited", "Weekly", "Every two weeks", "Monthly"),
        ],
      },
      {
        nameOne: "Return",
        nameMany: "Returns",
        links: ["account", "deal"],
        fields: [
          date("Returned on"),
          text("Item"),
          pick("Reason", "Damaged", "Wrong item", "Expired", "Not wanted"),
          pick("Outcome", "Replaced", "Refunded", "Credit note", "Refused"),
        ],
      },
    ],
    customFields: [
      on(ACCOUNT, pick("Payment terms", "Cash", "7 days", "14 days", "30 days")),
      on(ACCOUNT, num("Credit limit")),
      on(OPPORTUNITY, date("Delivery date")),
    ],
    pipelines: [],
    rules: [
      tell(
        "Order quiet for 3 days: tell the owner",
        "DEAL_IDLE",
        "This order has not moved for three days. Check stock and delivery.",
        3,
      ),
      task("New enquiry: send a price list", "LEAD_CREATED", "Send the price list and call", 1),
    ],
    templates: [
      sms(
        "SMS: order confirmed",
        `Hi {{contact_first_name}}, your order {{deal_name}} for {{deal_amount}} is confirmed. We will tell you when it leaves. ${SIGN_OFF}`,
      ),
      sms(
        "SMS: time to restock",
        `Hi {{contact_first_name}}, it has been a while since your last order for {{company}}. Shall I send the same again? ${SIGN_OFF}`,
      ),
    ],
    reports: [openByStage("Open orders by stage"), wonBySector("Sales by channel")],
  },

  mining: {
    recordTypes: [
      {
        nameOne: "Site",
        nameMany: "Sites",
        links: ["account", "deal"],
        fields: [
          text("Location"),
          pick("Kind", "Open pit", "Underground", "Processing plant", "Exploration"),
          text("Commodity"),
          yes("Induction needed for access"),
        ],
      },
      {
        nameOne: "Vendor registration",
        nameMany: "Vendor registrations",
        links: ["account"],
        fields: [
          text("Vendor number"),
          date("Registered on"),
          date("Expires on"),
          pick("Status", "Applied", "Approved", "Expired", "Suspended"),
        ],
      },
    ],
    customFields: [
      on(OPPORTUNITY, text("Tender number")),
      on(OPPORTUNITY, date("Submission deadline")),
      on(ACCOUNT, yes("Local content requirement")),
    ],
    pipelines: [
      {
        name: "Framework orders",
        stages: [
          { name: "Request received", probability: 0.5 },
          { name: "Quoted", probability: 0.7 },
          { name: "Purchase order", probability: 0.9 },
        ],
        won: "Delivered",
        lost: "Cancelled",
      },
    ],
    rules: [
      tell(
        "Tender quiet for 10 days: tell the owner",
        "DEAL_IDLE",
        "No contact on this tender for 10 days. Check with supply chain.",
        10,
      ),
      task(
        "Contract signed: plan mobilisation",
        "CONTRACT_SIGNED",
        "Plan site access, inductions and mobilisation",
        5,
      ),
    ],
    templates: [
      email(
        "Email: tender submitted",
        "Our submission for {{deal_name}}",
        `Hello {{contact_first_name}},\n\nWe have submitted our response for {{deal_name}}. Please tell me if the evaluation team needs anything clarified.\n\nKind regards,\n${SIGN_OFF}`,
      ),
      email(
        "Email: site visit request",
        "Request for a site visit",
        `Hello {{contact_first_name}},\n\nTo price this accurately we would like to visit the site. Could you suggest a date and tell us what inductions are needed?\n\nKind regards,\n${SIGN_OFF}`,
      ),
    ],
    reports: [openByStage("Tenders by stage"), wonBySector("Awarded value by commodity")],
  },

  agriculture: {
    recordTypes: [
      {
        nameOne: "Plot",
        nameMany: "Plots",
        links: ["account", "contact"],
        fields: [
          text("Location"),
          num("Hectares"),
          text("Crop"),
          pick("Water", "Rain-fed", "Irrigated"),
          pick("Tenure", "Owned", "Leased", "Customary"),
        ],
      },
      {
        nameOne: "Season",
        nameMany: "Seasons",
        links: ["account", "contact"],
        fields: [
          text("Crop"),
          date("Planted on"),
          date("Expected harvest"),
          num("Expected yield (tonnes)"),
          num("Actual yield (tonnes)"),
        ],
      },
      {
        nameOne: "Input loan",
        nameMany: "Input loans",
        links: ["account", "contact"],
        fields: [
          text("Inputs supplied"),
          num("Value"),
          date("Repayment due"),
          pick("Status", "Issued", "Part repaid", "Repaid", "Overdue"),
        ],
      },
    ],
    customFields: [
      on(ACCOUNT, num("Hectares farmed")),
      on(ACCOUNT, text("Main crop")),
      on(CONTACT, text("Co-operative")),
      on(LEAD, pick("Interested in", "Inputs", "Selling produce", "Outgrower scheme", "Training")),
    ],
    pipelines: [
      {
        name: "Offtake",
        stages: [
          { name: "Volume estimated", probability: 0.3 },
          { name: "Price agreed", probability: 0.6 },
          { name: "Collection planned", probability: 0.85 },
        ],
        won: "Collected and paid",
        lost: "Sold elsewhere",
      },
    ],
    rules: [
      task("New enquiry: plan a farm visit", "LEAD_CREATED", "Call the farmer and plan a visit", 3),
      tell(
        "Deal quiet for 14 days: tell the owner",
        "DEAL_IDLE",
        "No contact for two weeks. The season will not wait: call the farmer.",
        14,
      ),
    ],
    templates: [
      sms(
        "SMS: farm visit",
        `Hello {{contact_first_name}}, I would like to visit your farm this week to see how we can help. Which day suits you? ${SIGN_OFF}`,
      ),
      sms(
        "SMS: inputs ready",
        `Hello {{contact_first_name}}, your inputs are ready for collection. Reply to this message to arrange a day. ${SIGN_OFF}`,
      ),
    ],
    reports: [openByStage("Deals by stage"), wonBySector("Sales by value chain")],
  },

  construction: {
    recordTypes: [
      {
        nameOne: "Project",
        nameMany: "Projects",
        links: ["account", "deal"],
        fields: [
          text("Site address"),
          num("Contract value"),
          date("Start date"),
          date("Practical completion"),
          pick("Status", "Mobilising", "Under construction", "Snagging", "Handed over"),
        ],
      },
      {
        nameOne: "Variation",
        nameMany: "Variations",
        links: ["account", "deal"],
        fields: [
          text("Project"),
          num("Value"),
          date("Raised on"),
          pick("Status", "Raised", "Priced", "Approved", "Rejected"),
        ],
      },
    ],
    customFields: [
      on(OPPORTUNITY, text("Tender reference")),
      on(OPPORTUNITY, date("Bid deadline")),
      on(OPPORTUNITY, pick("Contract form", "Lump sum", "Bill of quantities", "Design and build")),
      on(ACCOUNT, pick("Client kind", "Private", "Developer", "Government", "Donor funded")),
    ],
    pipelines: [],
    rules: [
      tell(
        "Bid quiet for 7 days: tell the owner",
        "DEAL_IDLE",
        "Nothing has happened on this bid for a week. Check the deadline.",
        7,
      ),
      task(
        "Contract signed: plan site handover",
        "CONTRACT_SIGNED",
        "Agree the site handover date and programme",
        5,
      ),
    ],
    templates: [
      email(
        "Email: bid submitted",
        "Our bid for {{deal_name}}",
        `Hello {{contact_first_name}},\n\nWe have submitted our bid for {{deal_name}} at {{deal_amount}}. I am available to clarify any item in it.\n\nKind regards,\n${SIGN_OFF}`,
      ),
      email(
        "Email: site visit",
        "Arranging a site visit",
        `Hello {{contact_first_name}},\n\nBefore we price the works we would like to see the site. Please pick a time: {{meeting_link}}\n\nKind regards,\n${SIGN_OFF}`,
      ),
    ],
    reports: [openByStage("Bids by stage"), wonBySector("Awarded work by sector")],
  },

  logistics: {
    recordTypes: [
      {
        nameOne: "Shipment",
        nameMany: "Shipments",
        links: ["account", "deal"],
        fields: [
          text("Reference", true),
          text("From"),
          text("To"),
          pick("Mode", "Road", "Sea", "Air", "Rail"),
          date("Collected on"),
          date("Expected delivery"),
          pick("Status", "Booked", "In transit", "At the border", "Cleared", "Delivered"),
        ],
      },
      {
        nameOne: "Lane",
        nameMany: "Lanes",
        links: ["account"],
        fields: [
          text("From"),
          text("To"),
          num("Loads per month"),
          num("Agreed rate"),
          date("Rate valid until"),
        ],
      },
    ],
    customFields: [
      on(LEAD, text("Route")),
      on(LEAD, pick("Cargo", "General", "Refrigerated", "Hazardous", "Bulk", "Abnormal")),
      on(ACCOUNT, pick("Payment terms", "Prepaid", "7 days", "30 days")),
    ],
    pipelines: [],
    rules: [
      task("New enquiry: quote a rate today", "LEAD_CREATED", "Send the rate and transit time", 0),
      tell(
        "Quote quiet for 3 days: tell the owner",
        "DEAL_IDLE",
        "The customer has not answered the rate for three days. Call them.",
        3,
      ),
    ],
    templates: [
      sms(
        "SMS: rate quoted",
        `Hi {{contact_first_name}}, our rate for {{deal_name}} is {{deal_amount}}. Shall I book it? ${SIGN_OFF}`,
      ),
      sms(
        "SMS: shipment update",
        `Hi {{contact_first_name}}, an update on your shipment for {{company}}: it is on schedule. I will message you again when it is cleared. ${SIGN_OFF}`,
      ),
    ],
    reports: [openByStage("Open quotes by stage"), wonBySector("Revenue by trade lane")],
  },

  media: {
    recordTypes: [
      {
        nameOne: "Campaign booking",
        nameMany: "Campaign bookings",
        links: ["account", "deal"],
        fields: [
          pick("Medium", "Radio", "Television", "Print", "Outdoor", "Digital"),
          date("Starts"),
          date("Ends"),
          num("Spots or insertions"),
          pick("Status", "Booked", "Running", "Completed", "Cancelled"),
        ],
      },
      {
        nameOne: "Creative",
        nameMany: "Creatives",
        links: ["account", "deal"],
        fields: [
          text("Title"),
          pick("Format", "Audio", "Video", "Artwork", "Copy"),
          date("Due date"),
          pick("Status", "Briefed", "In production", "With client", "Approved"),
        ],
      },
    ],
    customFields: [
      on(ACCOUNT, text("Agency of record")),
      on(OPPORTUNITY, date("Campaign start")),
      on(OPPORTUNITY, pick("Medium", "Radio", "Television", "Print", "Outdoor", "Digital")),
    ],
    pipelines: [],
    rules: [
      task(
        "New brief: reply within a day",
        "LEAD_CREATED",
        "Reply to the brief with questions and a call time",
        1,
      ),
      tell(
        "Booking quiet for 5 days: tell the owner",
        "DEAL_IDLE",
        "No answer on this proposal for five days. Follow up before the dates go.",
        5,
      ),
    ],
    templates: [
      email(
        "Email: proposal",
        "Your campaign proposal",
        `Hello {{contact_first_name}},\n\nHere is our proposal for {{company}}: {{deal_name}}, at {{deal_amount}}.\n\nThe dates are held for a week. I can walk you through it: {{meeting_link}}\n\nKind regards,\n${SIGN_OFF}`,
      ),
      email(
        "Email: campaign report",
        "How your campaign performed",
        `Hello {{contact_first_name}},\n\nYour campaign has finished. I would like to share what ran and what it reached, and plan the next one.\n\nKind regards,\n${SIGN_OFF}`,
      ),
    ],
    reports: [openByStage("Bookings by stage"), wonByMonth("Booked revenue by month")],
  },

  hospitality: {
    recordTypes: [
      {
        nameOne: "Reservation",
        nameMany: "Reservations",
        links: ["account", "contact", "deal"],
        fields: [
          date("Arrives"),
          date("Departs"),
          num("Guests"),
          text("Room or package"),
          pick("Status", "Provisional", "Confirmed", "Checked in", "Checked out", "Cancelled"),
        ],
      },
      {
        nameOne: "Function",
        nameMany: "Functions",
        links: ["account", "deal"],
        fields: [
          pick("Kind", "Conference", "Wedding", "Dinner", "Training", "Party"),
          date("Date"),
          num("Number of people"),
          text("Venue or room"),
          yes("Catering included"),
        ],
      },
    ],
    customFields: [
      on(CONTACT, text("Dietary needs")),
      on(LEAD, date("Arrival date")),
      on(LEAD, num("Number of guests")),
    ],
    pipelines: [
      {
        name: "Events and conferences",
        stages: [
          { name: "Enquiry", probability: 0.15 },
          { name: "Site inspection", probability: 0.35 },
          { name: "Proposal sent", probability: 0.55 },
          { name: "Deposit paid", probability: 0.9 },
        ],
        won: "Hosted",
        lost: "Went elsewhere",
      },
    ],
    rules: [
      task(
        "New enquiry: answer within the hour",
        "LEAD_CREATED",
        "Reply with availability and rates",
        0,
      ),
      tell(
        "Booking quiet for 3 days: tell the owner",
        "DEAL_IDLE",
        "The guest has not answered the quote for three days. Follow up before the dates go.",
        3,
      ),
    ],
    templates: [
      sms(
        "SMS: booking confirmed",
        `Hello {{contact_first_name}}, your booking is confirmed. We look forward to welcoming you. If your plans change, reply to this message. ${SIGN_OFF}`,
      ),
      sms(
        "SMS: thank you for staying",
        `Hello {{contact_first_name}}, thank you for staying with us. We would love to hear how it was, and to welcome you back. ${SIGN_OFF}`,
      ),
    ],
    reports: [openByStage("Bookings by stage"), leadsBySource("Enquiries by source")],
  },

  custom: EMPTY_KIT,
};

/** A pack's kit; a pack with none, or an unknown key, has an empty one. */
export function kitFor(packKey: string | null | undefined): PackKit {
  return (packKey && KITS[packKey]) || EMPTY_KIT;
}

/** How many things each part of a kit holds, for the Settings summary. */
export function kitCounts(kit: PackKit): Record<KitPart, number> {
  return {
    recordTypes: kit.recordTypes.length,
    customFields: kit.customFields.length,
    pipelines: kit.pipelines.length,
    rules: kit.rules.length,
    templates: kit.templates.length,
    reports: kit.reports.length,
  };
}

/** True when the kit holds nothing at all. */
export function isEmptyKit(kit: PackKit): boolean {
  return KIT_PARTS.every((p) => kit[p].length === 0);
}
