import { describe, expect, it } from "vitest";

import { leadListToQuery, parseLeadListParams } from "./service";

// E9-09: the leads list can be filtered by how leads came in.
describe("the 'Came in via' filter", () => {
  it("reads known channels from the URL and drops unknown ones", () => {
    expect(parseLeadListParams({ channel: "WEB_FORM,EMAIL,FAX" }).channel).toEqual([
      "WEB_FORM",
      "EMAIL",
    ]);
  });

  it("is absent when not used, so existing links and params are unchanged", () => {
    expect(parseLeadListParams({})).not.toHaveProperty("channel");
    expect(leadListToQuery(parseLeadListParams({}))).toEqual({});
  });

  it("round-trips through the URL", () => {
    const p = parseLeadListParams({ channel: "SMS", status: "NEW" });
    expect(leadListToQuery(p)).toEqual({ status: "NEW", channel: "SMS" });
    expect(parseLeadListParams(leadListToQuery(p))).toEqual(p);
  });
});
