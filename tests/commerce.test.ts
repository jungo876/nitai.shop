import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startMigratedDb } from "./helpers/migrated-db";
import { NextRequest } from "next/server";
import { BASE, body, freshIp, makeReq } from "./helpers/http";
import { login, setupOtpOutbox, testPhone } from "./helpers/auth";
import { startRazorpayMock, useRazorpayMockEnv } from "./helpers/razorpay-mock";
import { COMPLETE_PROFILE, seedCatalog } from "./helpers/seed";

let ctx: Awaited<ReturnType<typeof startMigratedDb>>;
let rzp: Awaited<ReturnType<typeof startRazorpayMock>>;
let outbox: ReturnType<typeof setupOtpOutbox>;
let cart: typeof import("@/app/api/cart/route");
let setup: typeof import("@/app/api/auth/setup/route");
let createOrder: typeof import("@/app/api/payment/create-order/route");
let verify: typeof import("@/app/api/payment/verify/route");
let webhook: typeof import("@/app/api/payment/webhook/route");
let orders: typeof import("@/app/api/orders/route");
let productById: typeof import("@/app/api/products/[id]/route");
let ordersLib: typeof import("@/server/orders");

beforeAll(async () => {
  outbox = setupOtpOutbox();
  rzp = await startRazorpayMock();
  useRazorpayMockEnv(rzp.baseUrl);
  ctx = await startMigratedDb();
  cart = await import("@/app/api/cart/route");
  setup = await import("@/app/api/auth/setup/route");
  createOrder = await import("@/app/api/payment/create-order/route");
  verify = await import("@/app/api/payment/verify/route");
  webhook = await import("@/app/api/payment/webhook/route");
  orders = await import("@/app/api/orders/route");
  productById = await import("@/app/api/products/[id]/route");
  ordersLib = await import("@/server/orders");
});
afterAll(async () => {
  await ctx?.cleanup();
  await rzp?.stop();
});

async function customer(withProfile = true) {
  const u = await login(outbox);
  if (withProfile) {
    const r = await setup.POST(makeReq("POST", "/api/auth/setup", { body: COMPLETE_PROFILE, cookie: u.cookie }), undefined);
    expect(r.status).toBe(200);
  }
  return u;
}
const add = (cookie: string, b: object) => cart.POST(makeReq("POST", "/api/cart", { body: b, cookie }), undefined);
const getCart = async (cookie: string) => body<{ items: Array<Record<string, unknown>>; subtotal: number; has_unavailable: boolean }>(await cart.GET(makeReq("GET", "/api/cart", { cookie }), undefined));
const checkout = (cookie: string, method = "prepaid") => createOrder.POST(makeReq("POST", "/api/payment/create-order", { body: { payment_method: method }, cookie }), undefined);
const confirm = (cookie: string, b: object) => verify.POST(makeReq("POST", "/api/payment/verify", { body: b, cookie }), undefined);

describe("cart pricing rules", () => {
  it("prices from the database, not the client", async () => {
    const c = await seedCatalog(ctx.sql);
    const u = await customer(false);
    // client tries to sneak in a price — ignored by the schema
    expect((await add(u.cookie, { product_id: c.productId, variant_id: c.variantA, bulk_price_id: c.tier5, box_count: 5, price_per_unit: 1 })).status).toBe(201);
    const data = await getCart(u.cookie);
    expect(data.items[0]).toMatchObject({ price_per_unit: 450, total_units: 50, total_price: 22500, available: true });
    expect(data.subtotal).toBe(22500);
  });

  it("rejects a bulk tier from another pack size", async () => {
    const c = await seedCatalog(ctx.sql);
    const u = await customer(false);
    const r = await add(u.cookie, { product_id: c.productId, variant_id: c.variantB, bulk_price_id: c.tier10, box_count: 10 });
    expect(r.status).toBe(400);
  });

  it("rejects a bulk price with fewer boxes than the tier requires", async () => {
    const c = await seedCatalog(ctx.sql);
    const u = await customer(false);
    const r = await add(u.cookie, { product_id: c.productId, variant_id: c.variantA, bulk_price_id: c.tier10, box_count: 1 });
    expect(r.status).toBe(400);
  });

  it("refuses unavailable products and unpriced pack sizes", async () => {
    const oos = await seedCatalog(ctx.sql, { status: "out_of_stock" });
    const free = await seedCatalog(ctx.sql, { unitPrice: 0 });
    const u = await customer(false);
    expect((await add(u.cookie, { product_id: oos.productId, variant_id: oos.variantB, box_count: 1 })).status).toBe(409);
    expect((await add(u.cookie, { product_id: free.productId, variant_id: free.variantA, box_count: 1 })).status).toBe(409);
  });

  it("customers cannot change someone else's cart", async () => {
    const c = await seedCatalog(ctx.sql);
    const a = await customer(false);
    const b = await customer(false);
    await add(a.cookie, { product_id: c.productId, variant_id: c.variantB, box_count: 1 });
    const itemId = (await getCart(a.cookie)).items[0].id as string;
    const r1 = await cart.PATCH(makeReq("PATCH", "/api/cart", { body: { item_id: itemId, quantity: 99 }, cookie: b.cookie }), undefined);
    const r2 = await cart.DELETE(makeReq("DELETE", "/api/cart", { body: { item_id: itemId }, cookie: b.cookie }), undefined);
    expect([r1.status, r2.status]).toEqual([404, 404]);
    expect((await getCart(a.cookie)).items[0].quantity).toBe(1);
  });

  it("editing a product keeps cart items valid; removing a pack size removes its cart items (never ₹0)", async () => {
    const c = await seedCatalog(ctx.sql);
    const u = await customer(false);
    await add(u.cookie, { product_id: c.productId, variant_id: c.variantA, bulk_price_id: c.tier5, box_count: 5 });
    await add(u.cookie, { product_id: c.productId, variant_id: c.variantB, box_count: 1 });

    const [admin] = await ctx.sql`insert into users (phone_number, is_admin) values ('9000000001', true) on conflict (phone_number) do update set is_admin = true returning id`;
    const adminLogin = await login(outbox, "9000000001");
    expect(admin.id).toBeTruthy();
    // Admin changes the 5-box price to 440 and deletes pack size B.
    const put = await productById.PUT(
      makeReq("PUT", `/api/products/${c.productId}`, {
        cookie: adminLogin.cookie,
        body: {
          name: "Knockdown 1L", category: "Insecticide", status: "active",
          variants: [{ id: c.variantA, label: "1 L", unit_price: 500, units_per_box: 10, bulk_prices: [{ id: c.tier5, box_count: 5, price_per_unit: 440 }, { id: c.tier10, box_count: 10, price_per_unit: 425 }] }],
        },
      }),
      { params: Promise.resolve({ id: c.productId }) }
    );
    expect(put.status).toBe(200);
    const data = await getCart(u.cookie);
    expect(data.items).toHaveLength(1); // pack B's line removed with it
    expect(data.items[0]).toMatchObject({ variant_id: c.variantA, price_per_unit: 440, total_price: 22000 });
    expect(data.items.every((i) => (i.total_price as number) > 0)).toBe(true);
  });
});

describe("checkout and payment verification", () => {
  async function readyToPay(method: "prepaid" | "cod" = "prepaid") {
    const c = await seedCatalog(ctx.sql);
    const u = await customer();
    await add(u.cookie, { product_id: c.productId, variant_id: c.variantA, bulk_price_id: c.tier5, box_count: 5 }); // ₹22,500
    const res = await checkout(u.cookie, method);
    expect(res.status).toBe(201);
    return { u, c, pay: await body<{ order_id: string; razorpay_order_id: string; amount_paise: number; total: number; pay_now: number; remaining: number }>(res) };
  }

  it("requires a complete profile", async () => {
    const c = await seedCatalog(ctx.sql);
    const u = await customer(false);
    await add(u.cookie, { product_id: c.productId, variant_id: c.variantB, box_count: 1 });
    const r = await checkout(u.cookie);
    expect(r.status).toBe(409);
    expect((await body(r)).code).toBe("profile_incomplete");
  });

  it("creates a pending order and a Razorpay order for the exact amount", async () => {
    const { pay } = await readyToPay();
    expect(pay).toMatchObject({ amount_paise: 2_250_000, total: 22500, pay_now: 22500, remaining: 0 });
    expect(rzp.orders.get(pay.razorpay_order_id)?.amount).toBe(2_250_000);
    const [o] = await ctx.sql`select order_status, payment_status from orders where id = ${pay.order_id}`;
    expect(o).toEqual({ order_status: "pending_payment", payment_status: "pending" });
  });

  it("rejects a forged signature (no free orders)", async () => {
    const { u, pay } = await readyToPay();
    const real = rzp.pay(pay.razorpay_order_id);
    const r = await confirm(u.cookie, { ...real, razorpay_signature: "a".repeat(64) });
    expect(r.status).toBe(400);
    const [o] = await ctx.sql`select payment_status from orders where id = ${pay.order_id}`;
    expect(o.payment_status).toBe("pending");
  });

  it("rejects a payment whose amount does not match the order", async () => {
    const { u, pay } = await readyToPay();
    const underpaid = rzp.pay(pay.razorpay_order_id, { amount: 100 });
    expect((await confirm(u.cookie, underpaid)).status).toBe(400);
  });

  it("confirms a real payment, clears the bought items and is idempotent", async () => {
    const { u, pay } = await readyToPay();
    const p = rzp.pay(pay.razorpay_order_id);
    const r = await confirm(u.cookie, p);
    expect(r.status).toBe(200);
    expect(await body(r)).toMatchObject({ success: true, already: false, order_number: expect.stringMatching(/^NCK-\d{6}$/) });
    const [o] = await ctx.sql`select order_status, payment_status, razorpay_payment_id, paid_at, admin_seen_at from orders where id = ${pay.order_id}`;
    expect(o).toMatchObject({ order_status: "placed", payment_status: "paid", razorpay_payment_id: p.razorpay_payment_id, admin_seen_at: null });
    expect(o.paid_at).toBeTruthy();
    expect((await getCart(u.cookie)).items).toHaveLength(0);
    expect(await body(await confirm(u.cookie, p))).toMatchObject({ already: true });
    const list = await body<{ orders: unknown[] }>(await orders.GET(makeReq("GET", "/api/orders", { cookie: u.cookie }), undefined));
    expect(list.orders).toHaveLength(1);
  });

  it("COD charges only the advance and records the balance", async () => {
    const { u, pay } = await readyToPay("cod");
    expect(pay).toMatchObject({ total: 22500, pay_now: 2250, remaining: 20250, amount_paise: 225000 });
    await confirm(u.cookie, rzp.pay(pay.razorpay_order_id));
    const [o] = await ctx.sql`select payment_status, advance_amount, remaining_amount, remaining_payment_method from orders where id = ${pay.order_id}`;
    expect(o).toEqual({ payment_status: "advance_paid", advance_amount: 2250, remaining_amount: 20250, remaining_payment_method: "cash_on_delivery" });
  });

  it("another customer cannot confirm my order", async () => {
    const { pay } = await readyToPay();
    const other = await customer();
    const r = await confirm(other.cookie, rzp.pay(pay.razorpay_order_id));
    expect(r.status).toBe(403);
  });

  it("captures an authorized-only payment before confirming", async () => {
    const { u, pay } = await readyToPay();
    const p = rzp.pay(pay.razorpay_order_id, { status: "authorized" });
    expect((await confirm(u.cookie, p)).status).toBe(200);
    expect(rzp.payments.get(p.razorpay_payment_id)?.status).toBe("captured");
  });

  it("webhook confirms the order when the customer closed the browser; bad signatures are rejected", async () => {
    const { pay } = await readyToPay();
    const p = rzp.pay(pay.razorpay_order_id);
    const { raw, signature } = rzp.webhookBody("payment.captured", p.razorpay_payment_id);
    const bad = await webhook.POST(makeReq("POST", "/api/payment/webhook", { origin: null, headers: { "content-type": "application/json", "x-razorpay-signature": "0".repeat(64) } }), undefined);
    expect(bad.status).toBe(400);
    const { NextRequest } = await import("next/server");
    const good = await webhook.POST(
      new NextRequest("http://localhost:3000/api/payment/webhook", { method: "POST", body: raw, headers: { "content-type": "application/json", "x-razorpay-signature": signature } }),
      undefined
    );
    expect(good.status).toBe(200);
    const [o] = await ctx.sql`select payment_status, order_status from orders where id = ${pay.order_id}`;
    expect(o).toEqual({ payment_status: "paid", order_status: "placed" });
  });

  it("expires unpaid checkouts, but a late valid payment still becomes an order", async () => {
    const { u, pay } = await readyToPay();
    await ctx.sql`update orders set payment_expires_at = now() - interval '1 minute' where id = ${pay.order_id}`;
    expect(await ordersLib.expirePendingOrders()).toBeGreaterThanOrEqual(1);
    const [cancelled] = await ctx.sql`select order_status, cancel_reason from orders where id = ${pay.order_id}`;
    expect(cancelled).toEqual({ order_status: "cancelled", cancel_reason: "payment_timeout" });
    expect((await confirm(u.cookie, rzp.pay(pay.razorpay_order_id))).status).toBe(200);
    const [revived] = await ctx.sql`select order_status, payment_status from orders where id = ${pay.order_id}`;
    expect(revived).toEqual({ order_status: "placed", payment_status: "paid" });
  });

  it("refuses checkout while the store is closed", async () => {
    const c = await seedCatalog(ctx.sql);
    const u = await customer();
    await add(u.cookie, { product_id: c.productId, variant_id: c.variantB, box_count: 1 });
    await ctx.sql`update store_settings set store_status = 'closed', closed_message = 'Closed for Durga Puja'`;
    try {
      const r = await checkout(u.cookie);
      expect(r.status).toBe(409);
      expect((await body(r)).error).toBe("Closed for Durga Puja");
    } finally {
      await ctx.sql`update store_settings set store_status = 'open', closed_message = null`;
    }
  });

  it("handles paise-precise prices (₹4.35 × 30 units)", async () => {
    const c = await seedCatalog(ctx.sql);
    await ctx.sql`update product_variants set unit_price = 4.35, units_per_box = 30 where id = ${c.variantB}`;
    const u = await customer();
    await add(u.cookie, { product_id: c.productId, variant_id: c.variantB, box_count: 1 });
    const res = await checkout(u.cookie);
    expect(await body(res)).toMatchObject({ amount_paise: 13050, total: 130.5 });
  });
});

describe("money taken always means an order on our side", () => {
  async function ready() {
    const c = await seedCatalog(ctx.sql);
    const u = await customer();
    await add(u.cookie, { product_id: c.productId, variant_id: c.variantB, box_count: 2 });
    return u;
  }
  const start = async (cookie: string) => body<{ order_id: string; razorpay_order_id: string; amount_paise: number }>(await checkout(cookie));
  const myOrders = async (cookie: string) =>
    (await body<{ orders: Array<{ id: string; payment_status: string }> }>(await orders.GET(makeReq("GET", "/api/orders", { cookie }), undefined))).orders;
  const status = async (id: string) => (await ctx.sql`select order_status, payment_status, admin_notes from orders where id = ${id}`)[0];
  const hook = async (paymentId: string) => {
    const { raw, signature } = rzp.webhookBody("payment.captured", paymentId);
    const { NextRequest } = await import("next/server");
    return webhook.POST(new NextRequest("http://localhost:3000/api/payment/webhook", { method: "POST", body: raw, headers: { "content-type": "application/json", "x-razorpay-signature": signature } }), undefined);
  };

  it("a failed payment places no order, keeps the cart, and a retry works once", async () => {
    const u = await ready();
    const first = await start(u.cookie);
    const failed = rzp.pay(first.razorpay_order_id, { status: "failed" });
    expect((await confirm(u.cookie, failed)).status).toBe(402);
    expect(await myOrders(u.cookie)).toHaveLength(0);
    expect((await getCart(u.cookie)).items).toHaveLength(1);

    const retry = await start(u.cookie);
    expect((await confirm(u.cookie, rzp.pay(retry.razorpay_order_id))).status).toBe(200);
    expect(await myOrders(u.cookie)).toHaveLength(1);
    expect((await status(first.order_id)).order_status).toBe("cancelled");
  });

  it("double-tapping Pay leaves only one payable checkout", async () => {
    const u = await ready();
    const [a, b] = await Promise.all([checkout(u.cookie), checkout(u.cookie)]);
    expect([a.status, b.status]).toEqual([201, 201]);
    const open = await ctx.sql`select id from orders where user_id = ${u.user.id} and order_status = 'pending_payment'`;
    expect(open).toHaveLength(1);
  });

  it("the browser and Razorpay confirming the same payment together make one order", async () => {
    const u = await ready();
    const o = await start(u.cookie);
    const p = rzp.pay(o.razorpay_order_id);
    const results = await Promise.all([confirm(u.cookie, p), hook(p.razorpay_payment_id), confirm(u.cookie, p)]);
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(await myOrders(u.cookie)).toHaveLength(1);
  });

  it("the same, for a payment that still has to be captured", async () => {
    const u = await ready();
    const o = await start(u.cookie);
    const p = rzp.pay(o.razorpay_order_id, { status: "authorized" });
    const results = await Promise.all([confirm(u.cookie, p), hook(p.razorpay_payment_id)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect((await status(o.order_id)).payment_status).toBe("paid");
  });

  it("paying in two open tabs records both payments and flags one for a refund", async () => {
    const u = await ready();
    const tab1 = await start(u.cookie);
    const tab2 = await start(u.cookie);
    expect((await confirm(u.cookie, rzp.pay(tab2.razorpay_order_id))).status).toBe(200);
    expect((await confirm(u.cookie, rzp.pay(tab1.razorpay_order_id))).status).toBe(200);
    const s1 = await status(tab1.order_id);
    expect(s1.payment_status).toBe("paid"); // the money is recorded, never lost
    expect(s1.admin_notes ?? "").toMatch(/refund/i);
  });

  it("customer paid, closed the app, and no webhook arrived: the hourly job still finds the payment", async () => {
    const u = await ready();
    const o = await start(u.cookie);
    rzp.pay(o.razorpay_order_id); // paid at Razorpay, but our server never heard about it
    await ctx.sql`update orders set payment_expires_at = now() - interval '1 minute' where id = ${o.order_id}`;
    await ordersLib.expirePendingOrders();
    expect(await status(o.order_id)).toMatchObject({ order_status: "placed", payment_status: "paid" });
    expect((await getCart(u.cookie)).items).toHaveLength(0);
  });

  it("a payment for a checkout that was already cancelled is still found and recorded", async () => {
    const u = await ready();
    const o = await start(u.cookie);
    await ctx.sql`update orders set payment_expires_at = now() - interval '1 minute' where id = ${o.order_id}`;
    await ordersLib.expirePendingOrders(); // nothing paid yet: cancelled
    expect((await status(o.order_id)).order_status).toBe("cancelled");
    rzp.pay(o.razorpay_order_id); // customer pays late, webhook lost
    await ordersLib.expirePendingOrders();
    expect(await status(o.order_id)).toMatchObject({ order_status: "placed", payment_status: "paid" });
  });
});

describe("payments inside the Android app (Razorpay sends the customer back to /api/payment/callback)", () => {
  // Razorpay posts an ordinary form from its own site, so there is no session cookie and the Origin is razorpay.com.
  const callback = async (fields: Record<string, string>) => {
    const route = await import("@/app/api/payment/callback/route");
    const req = new NextRequest(`${BASE}/api/payment/callback`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://api.razorpay.com", "x-forwarded-for": freshIp() },
      body: new URLSearchParams(fields).toString(),
    });
    const res = await route.POST(req, undefined);
    return { status: res.status, location: res.headers.get("location") ?? "" };
  };
  async function started() {
    const c = await seedCatalog(ctx.sql);
    const u = await customer();
    expect((await add(u.cookie, { product_id: c.productId, variant_id: c.variantA, box_count: 1 })).status).toBe(201);
    return body<{ order_id: string; razorpay_order_id: string }>(await checkout(u.cookie));
  }

  it("a paid order is confirmed and the customer lands on the order page", async () => {
    const o = await started();
    const r = await callback(rzp.pay(o.razorpay_order_id));
    expect(r.status).toBe(303);
    expect(r.location).toBe(`${BASE}/orders/${o.order_id}?placed=1`);
    const [row] = await ctx.sql`select payment_status, order_status from orders where id = ${o.order_id}`;
    expect(row).toEqual({ payment_status: "paid", order_status: "placed" });
    // Razorpay retrying the same form, or the webhook arriving too, does not make a second order
    expect((await callback(rzp.pay(o.razorpay_order_id))).location).toContain(`/orders/`);
    expect((await ctx.sql`select count(*)::int as n from orders where razorpay_order_id = ${o.razorpay_order_id}`)[0].n).toBe(1);
  });

  it("a failed payment goes back to checkout with Razorpay's reason", async () => {
    await started();
    const r = await callback({ "error[code]": "BAD_REQUEST_ERROR", "error[description]": "Payment was cancelled by the user" });
    expect(r.status).toBe(303);
    const url = new URL(r.location);
    expect(url.pathname).toBe("/checkout");
    expect(url.searchParams.get("payment_error")).toBe("Payment was cancelled by the user. No money was taken for this attempt.");
  });

  it("a forged form (wrong signature) confirms nothing", async () => {
    const o = await started();
    const real = rzp.pay(o.razorpay_order_id);
    const r = await callback({ ...real, razorpay_signature: "0".repeat(64) });
    expect(new URL(r.location).pathname).toBe("/orders");
    const [row] = await ctx.sql`select payment_status from orders where id = ${o.order_id}`;
    expect(row.payment_status).not.toBe("paid");
  });

  it("a payment the bank did not complete says so and takes no money", async () => {
    const o = await started();
    const r = await callback(rzp.pay(o.razorpay_order_id, { status: "failed" }));
    const url = new URL(r.location);
    expect(url.pathname).toBe("/checkout");
    expect(url.searchParams.get("payment_error")).toMatch(/not completed/i);
  });

  it("opening the address directly just shows My Orders", async () => {
    const route = await import("@/app/api/payment/callback/route");
    const res = await route.GET(new NextRequest(`${BASE}/api/payment/callback`), undefined);
    expect(res.headers.get("location")).toBe(`${BASE}/orders`);
  });
});

describe("deleting an account (Google Play rule)", () => {
  const del = async (cookie: string, b: object = { confirm: "DELETE" }) => {
    const route = await import("@/app/api/account/delete/route");
    return route.POST(makeReq("POST", "/api/account/delete", { body: b, cookie }), undefined);
  };

  it("deletes the person's details, keeps placed orders for tax records, and logs them out", async () => {
    const c = await seedCatalog(ctx.sql);
    const u = await customer();
    expect((await add(u.cookie, { product_id: c.productId, variant_id: c.variantA, box_count: 1 })).status).toBe(201);
    const paid = await body<{ order_id: string; razorpay_order_id: string }>(await checkout(u.cookie));
    expect((await confirm(u.cookie, rzp.pay(paid.razorpay_order_id))).status).toBe(200);
    expect((await add(u.cookie, { product_id: c.productId, variant_id: c.variantB, box_count: 1 })).status).toBe(201);
    const open = await body<{ order_id: string }>(await checkout(u.cookie)); // unpaid checkout

    expect((await del(u.cookie, {})).status).toBe(400); // needs the confirmation word
    const res = await del(u.cookie);
    expect(res.status).toBe(200);
    expect((await body<{ orders_kept: number }>(res)).orders_kept).toBe(1);

    const id = u.user.id;
    for (const t of ["users", "business_profiles", "addresses", "cart_items", "sessions"]) {
      const col = t === "users" ? "id" : "user_id";
      expect((await ctx.sql.unsafe(`select count(*)::int as n from ${t} where ${col} = $1`, [id]))[0].n, t).toBe(0);
    }
    const [kept] = await ctx.sql`select user_id, order_status, customer_snapshot from orders where id = ${paid.order_id}`;
    expect(kept.user_id).toBeNull();
    expect(kept.order_status).toBe("placed");
    expect(kept.customer_snapshot).toMatchObject({ shop_name: COMPLETE_PROFILE.shop_name });
    const [cancelled] = await ctx.sql`select order_status, cancel_reason from orders where id = ${open.order_id}`;
    expect(cancelled).toEqual({ order_status: "cancelled", cancel_reason: "account_deleted" });
    // the old login no longer works
    const me = await import("@/app/api/auth/me/route");
    expect((await body<{ user: unknown }>(await me.GET(makeReq("GET", "/api/auth/me", { cookie: u.cookie }), undefined))).user).toBeNull();
    expect((await getCart(u.cookie)).items ?? []).toEqual([]);
  });

  it("an admin account cannot be deleted this way (the owner can never lock themselves out)", async () => {
    const phone = testPhone();
    await ctx.sql`insert into users (phone_number, is_admin) values (${phone}, true)`;
    const admin = await login(outbox, phone);
    const res = await del(admin.cookie);
    expect(res.status).toBe(409);
    expect((await ctx.sql`select count(*)::int as n from users where phone_number = ${phone}`)[0].n).toBe(1);
  });

  it("needs a login, and another website cannot trigger it", async () => {
    expect((await del("")).status).toBe(401);
    const u = await customer(false);
    const route = await import("@/app/api/account/delete/route");
    const cross = await route.POST(makeReq("POST", "/api/account/delete", { body: { confirm: "DELETE" }, cookie: u.cookie, origin: "https://evil.example" }), undefined);
    expect(cross.status).toBe(403);
    expect((await ctx.sql`select count(*)::int as n from users where id = ${u.user.id}`)[0].n).toBe(1);
  });
});

describe("stock limits", () => {
  async function tracked(stock: number) {
    const c = await seedCatalog(ctx.sql);
    await ctx.sql`update product_variants set stock_boxes = ${stock} where id = ${c.variantB}`;
    return c;
  }
  const buyer = async (c: { productId: string; variantB: string }, boxes = 1) => {
    const u = await customer();
    expect((await add(u.cookie, { product_id: c.productId, variant_id: c.variantB, box_count: boxes })).status).toBe(201);
    return u;
  };
  const stockOf = async (id: string) => (await ctx.sql`select stock_boxes, public.available_boxes(${id}) as available from product_variants where id = ${id}`)[0];

  it("3 boxes, 10 customers checking out at the same time: only 3 can pay", async () => {
    const c = await tracked(3);
    const buyers = [];
    for (let i = 0; i < 10; i++) buyers.push(await buyer(c));
    const results = await Promise.all(buyers.map((u) => checkout(u.cookie)));
    const ok = results.filter((r) => r.status === 201);
    expect(ok).toHaveLength(3);
    for (const r of results.filter((r) => r.status !== 201)) {
      expect(r.status).toBe(409);
      expect((await body(r)).code).toBe("out_of_stock");
    }
    expect(await stockOf(c.variantB)).toEqual({ stock_boxes: 3, available: 0 }); // held, not yet sold
  });

  it("paying subtracts stock; at 0 the product shows as sold out", async () => {
    const c = await tracked(2);
    const u = await buyer(c, 2);
    const o = await body<{ razorpay_order_id: string }>(await checkout(u.cookie));
    expect((await confirm(u.cookie, rzp.pay(o.razorpay_order_id))).status).toBe(200);
    expect(await stockOf(c.variantB)).toEqual({ stock_boxes: 0, available: 0 });
    const p = (await body<{ product_variants: Array<{ id: string; available_boxes: number | null }> }>(
      await productById.GET(makeReq("GET", `/api/products/${c.productId}`), { params: Promise.resolve({ id: c.productId }) })
    )).product_variants.find((v) => v.id === c.variantB);
    expect(p?.available_boxes).toBe(0);
    const late = await customer();
    expect((await add(late.cookie, { product_id: c.productId, variant_id: c.variantB, box_count: 1 })).status).toBe(409);
  });

  it("an unpaid checkout gives its boxes back after 30 minutes", async () => {
    const c = await tracked(1);
    const a = await buyer(c);
    const held = await body<{ order_id: string }>(await checkout(a.cookie));
    const b = await buyer(c).catch(() => null);
    expect(b).toBeNull(); // nothing left to add while held
    await ctx.sql`update orders set payment_expires_at = now() - interval '1 minute' where id = ${held.order_id}`;
    expect((await stockOf(c.variantB)).available).toBe(1);
    await buyer(c); // can buy again
  });

  it("cannot add more boxes than are left, across several cart lines", async () => {
    const c = await tracked(4);
    const u = await buyer(c, 3);
    const more = await add(u.cookie, { product_id: c.productId, variant_id: c.variantB, box_count: 3 }); // 2 × 3 = 6 boxes
    expect(more.status).toBe(409);
    expect((await body(more)).error).toMatch(/Only 4 boxes/);
  });

  it("stock lowered while in the cart: the cart says so and checkout waits", async () => {
    const c = await tracked(5);
    const u = await buyer(c, 3);
    await ctx.sql`update product_variants set stock_boxes = 2 where id = ${c.variantB}`;
    const line = (await getCart(u.cookie)).items[0];
    expect(line).toMatchObject({ available: false, unavailable_reason: expect.stringMatching(/Only 2 boxes left/) });
    expect((await checkout(u.cookie)).status).toBe(409);
  });

  it("a customer's own unfinished checkout does not block them", async () => {
    const c = await tracked(1);
    const u = await buyer(c);
    await checkout(u.cookie); // went to Razorpay, came back
    expect((await getCart(u.cookie)).items[0].available).toBe(true);
    expect((await checkout(u.cookie)).status).toBe(201); // replaces the first attempt
  });

  it("a late payment after the boxes were sold is kept, stock never goes below 0, and the owner is told", async () => {
    const c = await tracked(1);
    const a = await buyer(c);
    const first = await body<{ order_id: string; razorpay_order_id: string }>(await checkout(a.cookie));
    await ctx.sql`update orders set payment_expires_at = now() - interval '1 minute' where id = ${first.order_id}`;
    const b = await buyer(c);
    const second = await body<{ razorpay_order_id: string }>(await checkout(b.cookie));
    expect((await confirm(b.cookie, rzp.pay(second.razorpay_order_id))).status).toBe(200);
    expect((await confirm(a.cookie, rzp.pay(first.razorpay_order_id))).status).toBe(200); // a paid late
    expect((await stockOf(c.variantB)).stock_boxes).toBe(0);
    const [o] = await ctx.sql`select order_status, payment_status, admin_notes from orders where id = ${first.order_id}`;
    expect(o).toMatchObject({ order_status: "placed", payment_status: "paid" });
    expect(o.admin_notes).toMatch(/Not enough stock/);
  });

  it("raising the quantity in the cart past the stock is refused; lowering always works", async () => {
    const c = await tracked(3);
    const u = await buyer(c, 2);
    const line = (await getCart(u.cookie)).items[0] as { id: string };
    const patch = (quantity: number) => cart.PATCH(makeReq("PATCH", "/api/cart", { body: { item_id: line.id, quantity }, cookie: u.cookie }), undefined);
    const up = await patch(2); // 2 × 2 = 4 boxes, only 3
    expect(up.status).toBe(409);
    expect((await body(up)).error).toMatch(/Only 3 boxes/);
    // stock drops below what is in the cart: the customer can still lower it to fix the cart
    await ctx.sql`update product_variants set stock_boxes = 1 where id = ${c.variantB}`;
    expect((await getCart(u.cookie)).items[0]).toMatchObject({ available: false, unavailable_reason: expect.stringMatching(/please reduce or remove/) });
    await ctx.sql`update product_variants set stock_boxes = 2 where id = ${c.variantB}`;
    expect((await patch(1)).status).toBe(200);
    expect((await getCart(u.cookie)).items[0].available).toBe(true);
  });

  it("admin cancels a paid order: its boxes go back; bringing it back takes them again; old orders give back nothing", async () => {
    const c = await tracked(5);
    const u = await buyer(c, 2);
    const o = await body<{ order_id: string; razorpay_order_id: string }>(await checkout(u.cookie));
    expect((await confirm(u.cookie, rzp.pay(o.razorpay_order_id))).status).toBe(200);
    expect((await stockOf(c.variantB)).stock_boxes).toBe(3);

    const adminPhone = testPhone();
    await ctx.sql`insert into users (phone_number, is_admin) values (${adminPhone}, true)`;
    const admin = await login(outbox, adminPhone);
    const orders = await import("@/app/api/admin/orders/route");
    const setStatus = (order_status: string) =>
      orders.PATCH(makeReq("PATCH", "/api/admin/orders", { body: { order_id: o.order_id, order_status }, cookie: admin.cookie }), undefined);

    expect((await setStatus("cancelled")).status).toBe(200);
    expect((await stockOf(c.variantB)).stock_boxes).toBe(5);
    expect((await setStatus("cancelled")).status).toBe(200); // cancelling twice gives back nothing extra
    expect((await stockOf(c.variantB)).stock_boxes).toBe(5);
    expect((await setStatus("confirmed")).status).toBe(200);
    expect((await stockOf(c.variantB)).stock_boxes).toBe(3);
    expect((await setStatus("shipped")).status).toBe(200); // other status changes leave stock alone
    expect((await stockOf(c.variantB)).stock_boxes).toBe(3);

    // an order paid before stock was tracked: cancelling it must not invent boxes
    await ctx.sql`update order_items set stock_taken = false where order_id = ${o.order_id}`;
    expect((await setStatus("cancelled")).status).toBe(200);
    expect((await stockOf(c.variantB)).stock_boxes).toBe(3);
  });

  it("pack sizes without a stock number sell without a limit, as before", async () => {
    const c = await seedCatalog(ctx.sql);
    const u = await customer();
    expect((await add(u.cookie, { product_id: c.productId, variant_id: c.variantB, box_count: 500 })).status).toBe(201);
    expect((await checkout(u.cookie)).status).toBe(201);
  });
});
