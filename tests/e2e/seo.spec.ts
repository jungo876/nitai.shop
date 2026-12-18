import type { APIResponse } from "@playwright/test";
import { test, expect, apiProducts, newApiContext } from "./fixtures";

const FIRST = "Confidor Imidacloprid 17.8% SL";

async function head(res: APIResponse) {
  const html = await res.text();
  const pick = (re: RegExp) => html.match(re)?.[1].replace(/&amp;/g, "&") ?? "";
  return {
    html,
    title: pick(/<title>(.*?)<\/title>/),
    description: pick(/<meta name="description" content="([^"]*)"/),
    canonical: pick(/<link rel="canonical" href="([^"]*)"/),
    shareImage: pick(/<meta property="og:image" content="([^"]*)"/),
  };
}

test("every public page has its own address, title, description and share picture", async () => {
  const c = await newApiContext();
  const [p] = await apiProducts(c);
  const paths = ["/", "/products", "/store", "/companies", "/offers", "/contact", "/faq", "/terms", "/privacy", "/refund-policy", "/shipping-policy", `/products/${p.id}`];
  const seen = new Set<string>();
  for (const path of paths) {
    const h = await head(await c.get(path));
    expect(new URL(h.canonical).pathname, path).toBe(path);
    expect(h.title.length, `${path}: ${h.title}`).toBeLessThanOrEqual(65);
    expect(h.title.match(/NCK Agro/g) ?? [], `${path}: ${h.title}`).toHaveLength(1);
    expect(h.description.length, path).toBeGreaterThan(60);
    expect(h.description.length, path).toBeLessThanOrEqual(160);
    expect(h.shareImage, path).not.toBe("");
    expect(h.html.match(/<h1/g) ?? [], path).toHaveLength(1);
    expect(seen.has(h.title) || seen.has(h.description), path).toBe(false);
    seen.add(h.title).add(h.description);
  }
  // the share picture really exists
  const img = await c.get(new URL((await head(await c.get("/faq"))).shareImage).pathname);
  expect(img.headers()["content-type"]).toContain("image/");
  // pages that are not for search engines do not claim to be the home page
  expect((await head(await c.get("/cart"))).canonical).toBe("");
  expect(await (await c.get("/sitemap.xml")).text()).toContain("/faq</loc>");
  await c.dispose();
});

test("common questions are on the page and described for search engines", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("contentinfo").getByRole("link", { name: "Common questions" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Frequently asked questions" })).toBeVisible();
  const data = await page.locator('script[type="application/ld+json"]').allTextContents();
  const faq = data.map((d) => JSON.parse(d)).find((d) => d["@type"] === "FAQPage");
  expect(faq.mainEntity.length).toBeGreaterThanOrEqual(8);
  for (const q of faq.mainEntity) {
    await expect(page.getByRole("heading", { name: q.name })).toBeVisible();
    await expect(page.getByText(q.acceptedAnswer.text)).toBeVisible();
  }
});

test("a filtered products link never shows the unfiltered list", async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto("/products?home_category=Crop%20Nutrition");
  await expect(page.getByRole("heading", { level: 1, name: "Crop Nutrition" })).toBeVisible();
  await expect(page.getByText("Zinc Sulphate 33% Fertilizer")).toBeVisible();
  await expect(page.getByText(FIRST)).toBeHidden();
  await page.getByRole("link", { name: "All", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "All Products" })).toBeVisible();
  await expect(page.getByText(FIRST)).toBeVisible();

  await page.goto("/products?search=targa");
  await expect(page.getByText("Targa Super Herbicide")).toBeVisible();
  await expect(page.getByText(FIRST)).toBeHidden();
  expect(problems).toEqual([]);
});

test("before the page's scripts have loaded, the right part of the products page shows", async ({ page }) => {
  await page.route("**/_next/static/chunks/**/*.js", (r) => r.abort());
  await page.goto("/products");
  await expect(page.getByRole("heading", { level: 1, name: "All Products" })).toBeVisible();
  await page.goto("/products?home_category=Crop%20Nutrition");
  await expect(page.locator(".animate-shimmer").first()).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "All Products" })).toBeHidden();
});
