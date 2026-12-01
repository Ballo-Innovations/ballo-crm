import { expect, test } from "@playwright/test";

// Login page left panel: the greeting's last word gets the lime striped line shadow
// (docs/03-design/01-design-system.md, "Landing page"), and the logo needle settles on load.

test("the login greeting uses the lime line shadow and the logo settles", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByText("Let's close something.", { exact: true })).toBeVisible();
  const word = page.locator("[data-text='something.']");
  await expect(word).toHaveCount(1);
  const after = await word.evaluate((el) => {
    const s = getComputedStyle(el, "::after");
    return { anim: s.animationName, bg: s.backgroundImage };
  });
  expect(after.anim).toBe("line-shadow");
  expect(after.bg).toContain("rgb(198, 242, 90)");
  const needle = page.getByRole("img", { name: "BalloCRM" }).locator("[data-needle]");
  expect(await needle.evaluate((el) => getComputedStyle(el).animationName)).toBe("needle-settle");
});
