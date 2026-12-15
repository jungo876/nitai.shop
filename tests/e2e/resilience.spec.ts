import { test, expect, E2E } from "./fixtures";

const FIRST = "Confidor Imidacloprid 17.8% SL";
const down = { status: 503, contentType: "application/json", body: JSON.stringify({ error: "Something went wrong. Please try again." }) };

test("a brand that does not exist is a real not-found page", async ({ page }) => {
  expect((await page.goto("/company/00000000-0000-4000-8000-000000000000"))?.status()).toBe(404);
  expect((await page.goto("/company/not-an-id"))?.status()).toBe(404);
});

test("when a list cannot be loaded, the customer can try again", async ({ page }) => {
  let broken = true;
  await page.route("**/api/products?*", (r) => (broken ? r.fulfill(down) : r.continue()));

  await page.goto("/store");
  await page.getByRole("button", { name: "Herbicide" }).click();
  await expect(page.getByRole("alert").getByText("Something went wrong")).toBeVisible();
  await expect(page.getByText("No products found")).toBeHidden();

  broken = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Targa Super Herbicide")).toBeVisible();
  await expect(page.getByText(FIRST)).toBeHidden();

  // back to the full list that came with the page
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(page.getByText(FIRST)).toBeVisible();
});

test("a slow answer never replaces the list chosen after it", async ({ page }) => {
  await page.route("**/api/products?category=Herbicide*", async (r) => {
    await new Promise((done) => setTimeout(done, 1500));
    await r.continue();
  });
  await page.goto("/store");
  await page.getByRole("button", { name: "Herbicide" }).click();
  await page.getByRole("button", { name: "Fertilizer" }).click();
  await expect(page.getByText("Zinc Sulphate 33% Fertilizer")).toBeVisible();
  await page.waitForTimeout(2000);
  await expect(page.getByText("Zinc Sulphate 33% Fertilizer")).toBeVisible();
  await expect(page.getByText("Targa Super Herbicide")).toBeHidden();
});

test("voice search types what was said, and is hidden where it cannot work", async ({ page, browser }) => {
  await page.addInitScript(() => {
    class FakeSpeech {
      onresult: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        setTimeout(() => {
          this.onresult?.({ results: [[{ transcript: "Targa." }]] });
          this.onend?.();
        }, 200);
      }
      abort() {}
    }
    Object.assign(window, { SpeechRecognition: FakeSpeech });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Voice search" }).click();
  await expect(page.getByPlaceholder("Search products...")).toHaveValue("Targa");
  await expect(page.getByText("Targa Super Herbicide")).toBeVisible();

  const ctx = await browser.newContext({ baseURL: E2E.baseURL });
  const plain = await ctx.newPage();
  await plain.addInitScript(() => {
    Object.defineProperty(window, "SpeechRecognition", { value: undefined });
    Object.defineProperty(window, "webkitSpeechRecognition", { value: undefined });
  });
  await plain.goto("/");
  await expect(plain.getByPlaceholder("Search products...")).toBeVisible();
  await expect(plain.getByRole("button", { name: "Voice search" })).toBeHidden();
  await ctx.close();
});
