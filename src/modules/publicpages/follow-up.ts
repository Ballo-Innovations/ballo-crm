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

/**
 * What Brutus is asked to write: a thank-you and the next step, for this form's purpose. A form's
 * people often have no owner or company yet, so only their first name, the sender's name and
 * the link the sender adds before sending may be filled in; anything else would reach them as a gap.
 */
export const FOLLOW_UP_FIELDS_RULE =
  ". Use only {{contact_first_name}}, {{sender_name}} and {{meeting_link}} (straight after the call to action), no other fields.";

export function followUpGoal(title: string, intro: string | null): string {
  const base = `Thank the people who filled in our "${title.slice(0, 80)}" form and offer them the next step`;
  const about = intro?.trim() ? `. The form said: ${intro.trim()}` : "";
  const room = 299 - FOLLOW_UP_FIELDS_RULE.length;
  return (base + about).slice(0, room).replace(/[.!?\s]+$/, "") + FOLLOW_UP_FIELDS_RULE;
}

/** The campaign's name, so a form's follow-ups are easy to find. */
export function followUpName(title: string): string {
  return `Follow-up: ${title}`.slice(0, 120);
}
