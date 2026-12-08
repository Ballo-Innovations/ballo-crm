// publicpages module - following up a form's leads with a campaign. Pure: which channel reaches
// most of them, who that channel can reach, and the goal Brutus drafts the message for.

export type FollowUpPerson = { id: string; email: string | null; phone: string | null };
export type FollowUpChannel = "email" | "sms";

/** The channel that reaches the most people; email when it ties. Null when nobody can be reached. */
export function followUpChannel(people: readonly FollowUpPerson[]): FollowUpChannel | null {
  const email = people.filter((p) => p.email).length;
  const sms = people.filter((p) => p.phone).length;
  if (!email && !sms) return null;
  return email >= sms ? "email" : "sms";
}

/** The people a channel can reach, in order. */
export function reachableIds(people: readonly FollowUpPerson[], channel: FollowUpChannel) {
  return people.filter((p) => (channel === "email" ? p.email : p.phone)).map((p) => p.id);
}

/** A placeholder a follow-up message may use (a subset of the campaign merge fields). */
export type FollowUpField = "contact_first_name" | "company" | "sender_name" | "meeting_link";

/**
 * The placeholders every person being followed up can fill. A form's people often have no owner,
 * and a company only when they typed one, so a placeholder is allowed only when everyone has a
 * value for it; anything else would reach someone as a gap. The sender's name is always known,
 * and the meeting link is added by the sender before sending.
 */
export function followUpFields(
  leads: readonly { name: string; company: string }[],
): FollowUpField[] {
  const everyone = (pick: (l: { name: string; company: string }) => string) =>
    leads.length > 0 && leads.every((l) => pick(l).trim() !== "");
  return [
    ...(everyone((l) => l.name) || leads.length === 0 ? (["contact_first_name"] as const) : []),
    ...(everyone((l) => l.company) ? (["company"] as const) : []),
    "sender_name",
    "meeting_link",
  ];
}

const DEFAULT_FOLLOW_UP_FIELDS: FollowUpField[] = [
  "contact_first_name",
  "sender_name",
  "meeting_link",
];

/** What Brutus is asked to write: a thank-you and the next step, for this form's purpose. */
export function followUpGoal(
  title: string,
  intro: string | null,
  fields: readonly FollowUpField[] = DEFAULT_FOLLOW_UP_FIELDS,
): string {
  const rule = `. Use only ${fields.map((f) => `{{${f}}}`).join(", ")}, no other fields.`;
  const base = `Thank the people who filled in our "${title.slice(0, 80)}" form and offer them the next step`;
  const about = intro?.trim() ? `. The form said: ${intro.trim()}` : "";
  const room = 299 - rule.length;
  return (base + about).slice(0, room).replace(/[.!?\s]+$/, "") + rule;
}

/** The campaign's name, so a form's follow-ups are easy to find. */
export function followUpName(title: string): string {
  return `Follow-up: ${title}`.slice(0, 120);
}
