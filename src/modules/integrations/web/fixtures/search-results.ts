// Recorded-style search results for the mock search adapter (E13-07), so the lead engine runs
// with the network off. Fictional organisations only (seed rule E10-08). Keys are normalised
// queries; `default` answers anything else.

import type { SearchResult } from "../types";

export const SEARCH_FIXTURES: Record<string, SearchResult[]> = {
  default: [
    {
      title: "Kafue Basin Water Trust invites bids for a fibre link between its sites",
      url: "https://tenders.example.zm/notices/kbwt-2026-014",
      snippet:
        "Supply, installation and commissioning of a fibre link and managed connectivity for four sites in Kafue and Mazabuka. Closing date 15 January 2027.",
      publishedAt: "2026-11-28",
    },
    {
      title: "Chongwe Agro Processors opens new plant and regional office in Chongwe",
      url: "https://news.example.zm/business/chongwe-agro-new-plant",
      snippet:
        "The company says the plant will employ 300 people and needs reliable connectivity and hosting for its new ERP system.",
      publishedAt: "2026-11-25",
    },
    {
      title: "Luangwa Microfinance hiring an IT and network manager",
      url: "https://jobs.example.zm/listings/luangwa-microfinance-it-manager",
      snippet:
        "Luangwa Microfinance seeks an IT and network manager to oversee its branch network and data centre migration.",
      publishedAt: "2026-11-30",
    },
  ],
  "fibre tender zambia": [
    {
      title: "Kafue Basin Water Trust invites bids for a fibre link between its sites",
      url: "https://tenders.example.zm/notices/kbwt-2026-014",
      snippet:
        "Supply, installation and commissioning of a fibre link and managed connectivity for four sites. Closing date 15 January 2027.",
      publishedAt: "2026-11-28",
    },
  ],
};
