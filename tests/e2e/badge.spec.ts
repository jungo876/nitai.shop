import type { Locator, Page } from "@playwright/test";
import { test, expect, newPhone, apiLogin, apiCompleteProfile } from "./fixtures";

/**
 * Netlify's free plan adds a "Powered by Netlify" badge on top of every page.
 * It is not there locally, so these tests add a stand-in with the same id, place and size.
 */
async function addBadge(page: Page) {
  await page.evaluate(() => {
    const badge = document.createElement("iframe");
    badge.id = "nl-badge-frame";
    badge.style.cssText =
      "position:fixed;bottom:0;right:0;border:0;width:197px;height:64px;z-index:2147483645;background:#0e1e25;" +
      'clip-path:path("M 3 3 H 184 V 51 H 3 Z")';
    document.body.appendChild(badge);
  });
}

/** Every corner and the middle of the button can be tapped: nothing lies on top of it. */
async function expectTappable(button: Locator) {
  await expect(button).toBeVisible();
  await expect
    .poll(() =>
      button.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const spots = [[0.5, 0.5], [0.1, 0.2], [0.9, 0.2], [0.1, 0.8], [0.9, 0.8]];
        return spots.every(([x, y]) => el.contains(document.elementFromPoint(r.x + r.width * x, r.y + r.height * y)));
      })
    )
    .toBe(true);
}

const tab = (page: Page, name: string) => page.locator("nav.fixed").getByRole("link", { name });
const whatsapp = (page: Page) => page.getByRole("button", { name: /WhatsApp/ });

test("bottom menu stays at the very bottom when there is no badge", async ({ page }) => {
  await page.goto("/");
  const box = (await page.locator("nav.fixed").boundingBox())!;
  expect(Math.round(box.y + box.height)).toBe(page.viewportSize()!.height);
  expect(box.height).toBeLessThan(64);
});

test("the badge never covers the menu, WhatsApp or login buttons", async ({ page }) => {
  await page.goto("/");
  await addBadge(page);
  for (const name of ["Home", "Store", "Offers", "Account"]) await expectTappable(tab(page, name));

  await page.goto("/products");
  await page.getByText("Confidor Imidacloprid 17.8% SL").first().click();
  await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
  await expectTappable(whatsapp(page)); // the tab bar must not cover it either
  await addBadge(page);
  await expectTappable(whatsapp(page));
  await expectTappable(tab(page, "Account"));

  await whatsapp(page).click();
  await expectTappable(page.getByRole("dialog").getByRole("button", { name: "Send code" }));
});

test("the badge never covers the cart and checkout buttons", async ({ page }) => {
  await page.goto("/");
  await apiLogin(page.request, newPhone());
  await apiCompleteProfile(page.request);
  await page.goto("/products");
  await page.getByText("Confidor Imidacloprid 17.8% SL").first().click();
  await page.getByRole("button", { name: /Add to Cart/ }).click();
  await expect(page.getByRole("button", { name: /Added!/ })).toBeVisible();

  await page.goto("/cart");
  await addBadge(page);
  await expectTappable(page.getByRole("button", { name: /Proceed to Checkout/ }));
  await page.getByRole("button", { name: /Proceed to Checkout/ }).click();
  await expect(page).toHaveURL(/\/checkout/);
  await expectTappable(page.getByRole("button", { name: /Securely/ }));
});
