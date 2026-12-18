import { TemplateChannel } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { templateInputSchema } from "@/modules/templates/types";

import {
  fromStudioTokens,
  keptKit,
  keptPlans,
  keptTemplates,
  keptWords,
  readKept,
  type KeptKey,
} from "./kept";
import { EMPTY_BRAND_KIT } from "./types";

/** A browser store holding these keys, as the old studio wrote them (JSON strings). */
const store =
  (kept: Partial<Record<KeptKey, unknown>>) =>
  (key: KeptKey): string | null =>
    key in kept ? JSON.stringify(kept[key]) : null;

describe("the old studio's tags", () => {
  it("become merge fields where there is one, and plain words where there is not", () => {
    expect(fromStudioTokens("Hi @name at @company.")).toBe(
      "Hi {{contact_first_name}} at {{company}}.",
    );
    expect(fromStudioTokens('Teams in @city|"your town" and @province')).toBe(
      "Teams in your town and your province",
    );
    expect(fromStudioTokens("Hi @name|friend, call @phone")).toBe(
      "Hi {{contact_first_name}}, call ",
    );
    expect(fromStudioTokens("Mail sales@kafue.test or ask @boss")).toBe(
      "Mail sales@kafue.test or ask @boss",
    );
  });
});

describe("the brand kit a browser kept", () => {
  it("is nothing when the browser kept none", () => {
    expect(keptKit(store({}))).toBeNull();
  });

  it("reads the old profile, colours, products and examples", () => {
    const kit = keptKit(
      store({
        brand: {
          tagline: "Connecting Zambia",
          value: "Fibre for business",
          tone: "Friendly, Direct",
          language: "Nyanja",
          avoidWords: ["cheap", "cheap", ""],
          primary: "#123456",
          secondary: "green",
          accent: "#1a73e8",
          neutral: "#f2f2ee",
          headingFont: "Urbanist",
          bodyFont: "Inter",
          customers: "SMEs in Lusaka",
        },
        products: [
          { id: "pr1", name: "Fibre 100", description: "", price: "K4,500", link: "fibre.test" },
          { id: "pr2", name: " ", description: "No name", price: "", link: "" },
        ],
        good: [{ id: "x1", text: "Hi @name, 1 Gbps.", why: "Short" }],
        bad: [{ id: "x2", text: "", why: "Empty" }],
      }),
    );
    expect(kit).toMatchObject({
      tagline: "Connecting Zambia",
      tones: ["Friendly", "Direct"],
      language: "Nyanja",
      avoidWords: ["cheap"],
      colours: { primary: "#123456", secondary: EMPTY_BRAND_KIT.colours.secondary },
      products: [{ id: "pr1", name: "Fibre 100", price: "K4,500", link: "" }],
      good: [{ id: "x1", text: "Hi {{contact_first_name}}, 1 Gbps.", why: "Short" }],
      bad: [],
    });
  });

  it("copes with a store that does not read", () => {
    const broken = (key: KeptKey) => (key === "brand" ? "{not json" : null);
    expect(keptKit(broken)).toBeNull();
  });
});

describe("the plans a browser kept", () => {
  it("keeps each plan's messages as written, with merge fields and the channels", () => {
    const [plan, ...rest] = keptPlans(
      store({
        plans: [
          {
            id: "p1",
            goal: "Fibre for traders",
            savedAt: "2026-12-01T08:00:00Z",
            items: [
              {
                id: "a",
                date: "2026-12-10",
                channel: "sms",
                moment: "Teaser",
                rationale: "Open",
                sample: "Hi @name",
              },
              {
                id: "b",
                date: "2026-12-14",
                channel: "email",
                moment: "Launch",
                rationale: "Say it",
                sample: "Hi @name,\n\nIt is live.",
              },
              { id: "c", date: "soon", channel: "fax", moment: "x", sample: "x" },
            ],
          },
          { id: "p2", goal: "", items: [] },
        ],
      }),
    );
    expect(rest).toEqual([]);
    expect(plan).toMatchObject({
      goal: "Fibre for traders",
      startsOn: "2026-12-10",
      days: 5,
      channels: ["SMS", "EMAIL"],
    });
    expect(plan!.items).toEqual([
      {
        sendOn: "2026-12-10",
        channel: "SMS",
        moment: "Teaser",
        rationale: "Open",
        subject: "",
        body: "Hi {{contact_first_name}}",
      },
      {
        sendOn: "2026-12-14",
        channel: "EMAIL",
        moment: "Launch",
        rationale: "Say it",
        subject: "Launch: Fibre for traders",
        body: "Hi {{contact_first_name}},\n\nIt is live.",
      },
    ]);
  });
});

describe("the templates a browser kept", () => {
  it("become template inputs the Templates page accepts, one per template", () => {
    const inputs = keptTemplates(
      store({
        messages: [
          { id: "m1", name: "Promo", channel: "sms", purpose: "Advert", body: "Hi @name!" },
          { id: "m2", name: "Hello", channel: "whatsapp", purpose: "Advert", body: "Hi @name" },
          { id: "m3", name: "", channel: "sms", body: "No name" },
        ],
        emails: [
          {
            id: "e1",
            name: "Welcome",
            description: "",
            style: {
              backdrop: "#ffffff",
              canvas: "#ffffff",
              text: "#111111",
              accent: "#222222",
              font: "Monospace",
            },
            blocks: [
              { id: "b1", type: "heading", text: "Hello @name", level: 2, align: "left" },
              { id: "b2", type: "html", text: "<script>x</script>" },
              {
                id: "b3",
                type: "button",
                text: "Book",
                href: "https://book.test",
                align: "center",
              },
            ],
            versions: [],
          },
        ],
        whatsapp: [
          {
            id: "w1",
            name: "order_update",
            language: "en_US",
            category: "UTILITY",
            body: "Hi {{1}}, your order is ready.",
            samples: { "1": "Ruth" },
            status: "APPROVED",
            submittedAt: "2026-12-01T08:00:00Z",
          },
        ],
      }),
    );
    expect(inputs.map((i) => [i.channel, i.name])).toEqual([
      ["SMS", "Promo"],
      ["WHATSAPP", "Hello"],
      ["EMAIL", "Welcome"],
      ["WHATSAPP", "Order update"],
    ]);
    for (const input of inputs) expect(templateInputSchema.safeParse(input).success).toBe(true);
    expect(inputs[0]!.body).toBe("Hi {{contact_first_name}}!");
    const design = JSON.parse(inputs[2]!.design!) as { blocks: { type: string; text?: string }[] };
    expect(design.blocks.map((b) => b.type)).toEqual(["heading", "button"]);
    expect(design.blocks[0]!.text).toBe("Hello {{contact_first_name}}");
    expect(inputs[2]!.subject).toBe("Welcome");
    expect(inputs[3]).toMatchObject({
      body: "Hi Ruth, your order is ready.",
      waName: "order_update",
      waCategory: "UTILITY",
    });
  });
});

describe("bringing it over", () => {
  it("offers nothing when the browser kept nothing", () => {
    expect(readKept(store({}))).toBeNull();
    expect(readKept(store({ plans: [], messages: [] }))).toBeNull();
  });

  it("names what it would bring", () => {
    const kept = readKept(
      store({
        brand: { tagline: "x" },
        messages: [{ id: "m", name: "A", channel: "sms", body: "b" }],
      }),
    )!;
    expect(keptWords(kept)).toBe("a brand kit and 1 template");
    const plan = {
      goal: "Fibre",
      startsOn: "2026-12-10",
      days: 1,
      channels: [TemplateChannel.SMS],
      items: [],
    };
    expect(keptWords({ kit: null, plans: [plan, plan], templates: [] })).toBe("2 plans");
  });
});
