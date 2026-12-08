import { describe, expect, it } from "vitest";

import { brandedEmailHtml } from "./email-layout";

describe("brandedEmailHtml", () => {
  it("wraps plain text in the branded card with the subject as the heading", () => {
    const html = brandedEmailHtml("Your quote", "Hello Ruth,\n\nThanks for your time.");
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain(">Your quote</h1>");
    expect(html).toContain("Hello Ruth,</p>");
    expect(html).toContain("Thanks for your time.");
  });

  it("escapes text so it cannot inject markup", () => {
    const html = brandedEmailHtml("Hi <b>", "<script>x</script> & a@b.zm");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("a&#64;b.zm");
  });

  it("makes links clickable and adds a button when there is one link", () => {
    const html = brandedEmailHtml("Sign", "Open https://x.zm/s/abc.");
    expect(html).toContain('href="https://x.zm/s/abc"');
    expect(html).toContain("Open &rarr;");
  });

  it("shows no button when there are no links or several", () => {
    expect(brandedEmailHtml("S", "No links here")).not.toContain("&rarr;");
    expect(brandedEmailHtml("S", "https://a.zm and https://b.zm")).not.toContain("&rarr;");
  });
});
