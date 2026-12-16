// enquiry module - the public form's schemas and messages (page review option C), the same in
// the browser, which checks a field as the visitor fixes it, and on the server
// (submitWebsiteEnquiry and the confirmation's changes). Safe to import in the browser.

import { z } from "zod";

import { enquiryPhone, sectionOfGrade } from "./service";
import { CALL_TIMES, REPLY_PATHS } from "./types";

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

const optionalText = (max: number, message: string) =>
  z.preprocess(blankToUndefined, z.string().trim().max(max, message).optional());

/** The public form's messages, the same in the browser and on the server. */
export const ENQUIRY_MESSAGES = {
  name: "Enter your name.",
  nameLong: "Keep it under 120 characters.",
  email: "Enter your email, so we can reply.",
  emailBad: "Enter an email like name@company.co.zm.",
  phone: "Enter your phone number, so we can call you.",
  phoneBad: "Enter a phone number like 97 555 0142.",
  grade: "Pick a grade from the list.",
} as const;

const anEmail = z.email();

/** The person's name: the field every path asks for. */
const contactNameSchema = z.preprocess(
  (v) => (typeof v === "string" ? v : ""),
  z.string().trim().min(1, ENQUIRY_MESSAGES.name).max(120, ENQUIRY_MESSAGES.nameLong),
);

/** One of the choices, or the default when it is missing or unknown (older forms send none). */
const oneOf = <T extends readonly [string, ...string[]]>(values: T, fallback: T[number]) =>
  z.preprocess(
    (v) => (typeof v === "string" && (values as readonly string[]).includes(v) ? v : fallback),
    z.enum(values),
  );

/**
 * The public website form (`/enquiry`, page review option C): "Call me back" asks for a phone
 * number, a name and a time; "Email us" for a name and an email, with an optional company (a
 * school's grade instead) and message. A form that says neither is an email enquiry, as the
 * form was before. `website` is a honeypot: people never see it, so a filled one means a bot.
 */
export const enquirySchema = z
  .object({
    path: oneOf(REPLY_PATHS, "email"),
    contactName: contactNameSchema,
    phone: z.preprocess(blankToUndefined, z.string().trim().max(40).optional()),
    email: z.preprocess(blankToUndefined, z.string().trim().max(320).optional()),
    company: optionalText(120, ENQUIRY_MESSAGES.nameLong),
    grade: optionalText(40, ENQUIRY_MESSAGES.grade),
    message: optionalText(1500, "Keep your message under 1,500 characters."),
    when: oneOf(CALL_TIMES, "ASAP"),
    consent: z.preprocess((v) => v === true || v === "true" || v === "on", z.boolean()),
    website: z.string().optional(),
  })
  .superRefine((v, ctx) => {
    // Same order as the form, so the first message is the first field on screen.
    if (v.path === "call" && !v.phone)
      ctx.addIssue({ code: "custom", path: ["phone"], message: ENQUIRY_MESSAGES.phone });
    if (v.phone && !enquiryPhone(v.phone))
      ctx.addIssue({ code: "custom", path: ["phone"], message: ENQUIRY_MESSAGES.phoneBad });
    if (v.path === "email" && !v.email)
      ctx.addIssue({ code: "custom", path: ["email"], message: ENQUIRY_MESSAGES.email });
    if (v.email && !anEmail.safeParse(v.email).success)
      ctx.addIssue({ code: "custom", path: ["email"], message: ENQUIRY_MESSAGES.emailBad });
    if (v.grade && !sectionOfGrade(v.grade))
      ctx.addIssue({ code: "custom", path: ["grade"], message: ENQUIRY_MESSAGES.grade });
  });
export type EnquiryInput = z.output<typeof enquirySchema>;

/** "Change the number" from the confirmation: the call fields again. */
export const callChangeSchema = z
  .object({
    contactName: contactNameSchema,
    phone: z.preprocess(blankToUndefined, z.string().trim().max(40).optional()),
    when: oneOf(CALL_TIMES, "ASAP"),
  })
  .superRefine((v, ctx) => {
    if (!v.phone) ctx.addIssue({ code: "custom", path: ["phone"], message: ENQUIRY_MESSAGES.phone });
    else if (!enquiryPhone(v.phone))
      ctx.addIssue({ code: "custom", path: ["phone"], message: ENQUIRY_MESSAGES.phoneBad });
  });
