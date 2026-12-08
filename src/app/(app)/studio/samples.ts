import {
  DEFAULT_STYLE,
  newBlock,
  type Block,
  type BlockType,
  type EmailStyle,
} from "@/modules/studio/service";

export type EmailTemplate = {
  id: string;
  name: string;
  description: string;
  blocks: Block[];
  style: EmailStyle;
  updatedAt: string;
  versions: { at: string; blocks: Block[]; style: EmailStyle }[];
};

const b = (type: BlockType, over: Partial<Block> = {}): Block => ({ ...newBlock(type), ...over });

/** Starting points for a new email. */
export const EMAIL_SAMPLES: {
  name: string;
  description: string;
  emoji: string;
  blocks: () => Block[];
}[] = [
  { name: "Blank", description: "Start from an empty page", emoji: "📄", blocks: () => [] },
  {
    name: "Welcome",
    description: "Greet a new customer with a short note and one action",
    emoji: "👋",
    blocks: () => [
      b("heading", { text: "Welcome to the network, @name" }),
      b("text", {
        text: "Thanks for choosing us for @company. Your account manager will call within one working day to plan your installation.",
      }),
      b("button", { text: "Book your site survey" }),
      b("divider"),
      b("text", {
        text: "Questions? Reply to this email and a person will answer.",
        align: "center",
      }),
    ],
  },
  {
    name: "Newsletter",
    description: "A monthly round-up with two stories side by side",
    emoji: "📰",
    blocks: () => [
      b("image", { text: "Banner image" }),
      b("heading", { text: "This month at a glance" }),
      b("text", { text: "Hi @name, here is what changed on the network and what is coming next." }),
      b("columns", {
        left: "New fibre routes\nWe lit three new routes around @city this month.",
        right: "Customer story\nHow a Lusaka bank cut its outage time by half.",
      }),
      b("button", { text: "Read the full update" }),
      b("social", { text: "Facebook, LinkedIn, X" }),
    ],
  },
  {
    name: "One-time code",
    description: "A sign-in code, large and easy to copy",
    emoji: "🔐",
    blocks: () => [
      b("heading", { text: "Your sign-in code", align: "center" }),
      b("heading", { text: "482 913", level: 1, align: "center" }),
      b("text", {
        text: "It expires in 10 minutes. If you did not ask for it, ignore this email.",
        align: "center",
      }),
    ],
  },
  {
    name: "Quote follow-up",
    description: "Chase a quote politely, with the next step",
    emoji: "📑",
    blocks: () => [
      b("heading", { text: "Your quote, @name", level: 2 }),
      b("text", {
        text: "Last week we sent @company a quote for dedicated internet. Is anything holding it up? Happy to adjust the speed or the term.",
      }),
      b("button", { text: "View the quote" }),
      b("text", { text: "Or reply with a time and I will call you." }),
    ],
  },
  {
    name: "Meeting reminder",
    description: "Remind someone of a booked meeting",
    emoji: "📅",
    blocks: () => [
      b("heading", { text: "See you tomorrow, @name", level: 2 }),
      b("text", { text: "Tomorrow at 10:00 at our Lusaka office. It takes about 30 minutes." }),
      b("button", { text: "Add to calendar" }),
    ],
  },
  {
    name: "Respond to inquiry",
    description: "Answer someone who filled in a form",
    emoji: "💬",
    blocks: () => [
      b("text", { text: "Hi @name," }),
      b("text", {
        text: "Thanks for getting in touch about connectivity for @company. I have a few questions so I can send the right options.",
      }),
      b("text", { text: "When suits you for a 15-minute call this week?" }),
      b("button", { text: "Pick a time" }),
    ],
  },
];

export function emailFromSample(index: number): Omit<EmailTemplate, "id" | "updatedAt"> {
  const s = EMAIL_SAMPLES[index]!;
  return {
    name: s.name === "Blank" ? "Untitled email" : s.name,
    description: s.description,
    blocks: s.blocks(),
    style: { ...DEFAULT_STYLE },
    versions: [],
  };
}
