import type { Page } from "@playwright/test";
import { test, expect, newPhone, loginInSheet, completeProfileForm, apiLogin, apiCompleteProfile, E2E } from "./fixtures";

async function openProduct(page: Page, name: string) {
  await page.goto("/products");
  await page.getByText(name).first().click();
  await expect(page).toHaveURL(/\/products\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: new RegExp(name.split(" ")[0]) })).toBeVisible();
}

/** What the server says the customer must pay now (in paise), read before paying. */
async function expectedPayNowPaise(page: Page, method: "prepaid" | "cod") {
  const s = await (await page.request.get("/api/checkout/summary")).json();
  const total = Math.round(s.subtotal * 100);
  return method === "prepaid" ? total : Math.round((total * s.settings.cod_advance_percent) / 100);
}

test("new customer: login, profile, cart, prepaid payment", async ({ page, rzp }) => {
  const phone = newPhone();
  await openProduct(page, "Confidor Imidacloprid 17.8% SL");
  const productUrl = page.url();

  // Guest tries to add -> login sheet -> new account -> profile form -> back to the product
  await page.getByRole("button", { name: /Add to Cart/ }).click();
  await loginInSheet(page, phone);
  await completeProfileForm(page);
  await expect(page).toHaveURL(productUrl);

  await page.getByRole("button", { name: /Add to Cart/ }).click();
  await expect(page.getByRole("button", { name: /Added!/ })).toBeVisible();

  await page.goto("/cart");
  await expect(page.getByText("Confidor Imidacloprid 17.8% SL").first()).toBeVisible();
  await page.getByRole("button", { name: /Proceed to Checkout/ }).click();

  await expect(page).toHaveURL(/\/checkout/);
  await expect(page.getByText("12 Station Road, Ward 4")).toBeVisible();
  const payButton = page.getByRole("button", { name: /Securely/ });
  await expect(payButton).toBeEnabled();
  const expected = await expectedPayNowPaise(page, "prepaid");

  await payButton.click();
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}\?placed=1/);
  await expect(page.getByText("Thank you! Your order is placed.")).toBeVisible();
  await expect(page.getByText("Fully paid").first()).toBeVisible();
  expect(rzp.lastOptions()?.amount).toBe(expected);
  expect(rzp.lastOptions()?.key).toBe(E2E.keyId);
  expect(rzp.lastOptions()?.redirect).toBeUndefined(); // a normal browser keeps the usual payment window

  // Cart is empty afterwards, and the order is in My Orders
  const cart = await (await page.request.get("/api/cart")).json();
  expect(cart.items).toHaveLength(0);
  await page.goto("/orders");
  await expect(page.getByText(/Confidor|NCK-|#/).first()).toBeVisible();
});

test("cash on delivery: pays only the advance", async ({ page, rzp }) => {
  await page.goto("/");
  await apiLogin(page.request, newPhone());
  await apiCompleteProfile(page.request);

  await openProduct(page, "Targa Super Herbicide");
  await page.getByRole("button", { name: /Buy Now/ }).click();
  await expect(page).toHaveURL(/\/checkout/);

  await page.getByRole("button", { name: /Cash on Delivery/ }).click();
  await expect(page.getByText(/advance\)/).first()).toBeVisible();
  const expected = await expectedPayNowPaise(page, "cod");
  await page.getByRole("button", { name: /Securely/ }).click();

  await expect(page.getByText("Thank you! Your order is placed.")).toBeVisible();
  await expect(page.getByText("Advance paid").first()).toBeVisible();
  expect(rzp.lastOptions()?.amount).toBe(expected);
});

test("failed or cancelled payment keeps the cart and allows retry", async ({ page, rzp }) => {
  await page.goto("/");
  await apiLogin(page.request, newPhone());
  await apiCompleteProfile(page.request);

  await openProduct(page, "Nativo Fungicide 75 WG");
  await page.getByRole("button", { name: /Buy Now/ }).click();
  await expect(page).toHaveURL(/\/checkout/);
  const payButton = page.getByRole("button", { name: /Securely/ });
  await expect(payButton).toBeEnabled();

  await rzp.mode("fail");
  await payButton.click();
  await expect(page.getByRole("alert").filter({ hasText: "Payment failed" })).toBeVisible();
  await expect(page).toHaveURL(/\/checkout/);

  await rzp.mode("dismiss");
  await payButton.click();
  await expect(payButton).toBeEnabled();

  const cart = await (await page.request.get("/api/cart")).json();
  expect(cart.items.length).toBeGreaterThan(0);

  await rzp.mode("pay");
  await payButton.click();
  await expect(page.getByText("Thank you! Your order is placed.")).toBeVisible();
});

test("tampered payment signature is rejected", async ({ page }) => {
  await page.goto("/");
  await apiLogin(page.request, newPhone());
  await apiCompleteProfile(page.request);
  const products = await (await page.request.get("/api/products")).json();
  const p = products.find((x: { name: string }) => x.name.startsWith("Zinc"));
  await page.request.post("/api/cart", { data: { product_id: p.id, variant_id: p.product_variants[0].id, box_count: 1 } });
  const created = await (await page.request.post("/api/payment/create-order", { data: { payment_method: "prepaid" } })).json();
  const r = await page.request.post("/api/payment/verify", {
    data: { razorpay_order_id: created.razorpay_order_id, razorpay_payment_id: "pay_fake123", razorpay_signature: "0".repeat(64) },
  });
  expect(r.status()).toBe(400);
  const order = await (await page.request.get(`/api/orders/${created.order_id}`)).json();
  expect(order.order.payment_status).toBe("pending");
});

test.describe("inside the Android app", () => {
  // The app adds this to its browser name (mobile/capacitor.config.json → appendUserAgent).
  test.use({ userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7 Build/UQ1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36 NCKAgroApp/1.1" });

  test("Razorpay runs in app mode and its redirect back places the order", async ({ page, rzp }) => {
    await page.goto("/");
    await apiLogin(page.request, newPhone());
    await apiCompleteProfile(page.request);

    await openProduct(page, "Targa Super Herbicide");
    await page.getByRole("button", { name: /Buy Now/ }).click();
    await expect(page).toHaveURL(/\/checkout/);
    const payButton = page.getByRole("button", { name: /Securely/ });
    await expect(payButton).toBeEnabled();

    // A declined card comes back to checkout with the reason, and nothing was charged
    await rzp.mode("fail");
    await payButton.click();
    await expect(page.getByRole("alert").filter({ hasText: "Card declined (test). No money was taken" })).toBeVisible();
    await expect(page).toHaveURL(/\/checkout$/); // the message is not left in the address

    await page.getByRole("button", { name: /Securely/ }).click(); // pay mode is the default after a page load
    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}\?placed=1/);
    await expect(page.getByText("Thank you! Your order is placed.")).toBeVisible();
    expect(rzp.lastOptions()).toMatchObject({ redirect: true, webview_intent: true, callback_url: `${E2E.baseURL}/api/payment/callback` });
  });
});

test("a customer can delete their account from the Account page", async ({ page }) => {
  await page.goto("/");
  await apiLogin(page.request, newPhone());
  await apiCompleteProfile(page.request);
  await page.goto("/account");

  await page.getByRole("button", { name: "Delete my account" }).click();
  await expect(page.getByRole("heading", { name: "Delete your account?" })).toBeVisible();
  await page.getByRole("button", { name: "Keep my account" }).click(); // changing your mind works
  await page.getByRole("button", { name: "Delete my account" }).click();
  await page.getByRole("button", { name: "Yes, delete it" }).click();

  await expect(page.getByRole("heading", { name: "Your account has been deleted" })).toBeVisible();
  const me = await (await page.request.get("/api/auth/me")).json();
  expect(me.user).toBeNull();

  // The public page Google Play links to
  await page.goto("/delete-account");
  await expect(page.getByRole("heading", { level: 1, name: "Delete your NCK Agro account" })).toBeVisible();
  await expect(page.getByText("What is kept, and for how long")).toBeVisible();
});
