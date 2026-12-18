// The key accounts page's demo data (page review, 16 Dec 2026): account plans on a few Tier 1
// and Tier 2 accounts, so the plan column shows progress, a task due soon, overdue tasks and a
// plan that is all done. Pure: seed.ts writes it, and only where an account has no plan yet.

export type DemoPlanTask = { task: string; done: boolean; dueDate: string | null };

export type DemoKeyPlan = {
  account: string;
  objectives: string;
  strategy: string;
  playbook: DemoPlanTask[];
};

const DAY = 86_400_000;

/**
 * Plans for the first four key accounts given (by name): the first and the fourth have an
 * overdue task, the third is all done. Due dates count from `today` (UTC midnight).
 */
export function keyAccountPlansDemo(accounts: readonly string[], today: Date): DemoKeyPlan[] {
  const on = (days: number) => new Date(today.getTime() + days * DAY).toISOString().slice(0, 10);
  const plans: Omit<DemoKeyPlan, "account">[] = [
    {
      objectives:
        "Renew the core connectivity contract for three years and add the two new branches.",
      strategy:
        "Win the finance director with a total cost comparison, and get the IT manager to champion the SD-WAN pilot.",
      playbook: [
        { task: "Map the buying committee", done: true, dueDate: on(-30) },
        { task: "Run the SD-WAN pilot at the head office", done: true, dueDate: on(-14) },
        { task: "Send the total cost comparison to the finance director", done: false, dueDate: on(-5) },
        { task: "Book the renewal review meeting", done: false, dueDate: on(9) },
      ],
    },
    {
      objectives: "Grow from two sites to the whole regional network this year.",
      strategy: "Lead with the uptime figures from the pilot sites and offer a phased roll-out.",
      playbook: [
        { task: "Share the uptime report for the pilot sites", done: true, dueDate: on(-7) },
        { task: "Agree the phase one site list", done: false, dueDate: on(4) },
        { task: "Present the phased roll-out to procurement", done: false, dueDate: on(20) },
      ],
    },
    {
      objectives: "Keep every service renewed on time, with no high priority cases open.",
      strategy: "Quarterly service reviews with the operations lead.",
      playbook: [
        { task: "Hold the quarterly service review", done: true, dueDate: on(-21) },
        { task: "Close the open fault reports", done: true, dueDate: on(-10) },
        { task: "Confirm next year's budget line", done: true, dueDate: on(-3) },
      ],
    },
    {
      objectives: "Move their data centre colocation to our Lusaka site.",
      strategy: "Arrange a site tour for the technical team before the proposal.",
      playbook: [
        { task: "Book a data centre tour", done: false, dueDate: on(-2) },
        { task: "Draft the migration plan", done: false, dueDate: null },
      ],
    },
  ];
  return accounts.slice(0, plans.length).map((account, i) => ({ account, ...plans[i]! }));
}
