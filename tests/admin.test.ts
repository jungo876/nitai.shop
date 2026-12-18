import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startMigratedDb } from "./helpers/migrated-db";
import { body, makeReq } from "./helpers/http";
import { login, setupOtpOutbox, testPhone } from "./helpers/auth";
import { startRazorpayMock, useRazorpayMockEnv } from "./helpers/razorpay-mock";
import { COMPLETE_PROFILE, seedCatalog } from "./helpers/seed";

let ctx: Awaited<ReturnType<typeof startMigratedDb>>;
let rzp: Awaited<ReturnType<typeof startRazorpayMock>>;
let outbox: ReturnType<typeof setupOtpOutbox>;
let admin: { cookie: string; user: { id: string } };
let customer: { cookie: string; user: { id: string } };

const ctxFor = (id: string) => ({ params: Promise.resolve({ id }) });

beforeAll(async () => {
  outbox = setupOtpOutbox();
  rzp = await startRazorpayMock();
  useRazorpayMockEnv(rzp.baseUrl);
  ctx = await startMigratedDb();
  const adminPhone = testPhone();
  await ctx.sql`insert into users (phone_number, is_admin) values (${adminPhone}, true)`;
  admin = await login(outbox, adminPhone);
  customer = await login(outbox);
});
afterAll(async () => {
  await ctx?.cleanup();
  await rzp?.stop();
});

describe("admin authorization", () => {
  it("every admin endpoint refuses visitors (401) and customers (403)", async () => {
    const id = "00000000-0000-4000-8000-000000000000";
    const endpoints: Array<[string, string, () => Promise<{ [m: string]: (...a: never[]) => Promise<Response> }>, object?]> = [
      ["GET", "/api/admin/orders", () => import("@/app/api/admin/orders/route")],
      ["PATCH", "/api/admin/orders", () => import("@/app/api/admin/orders/route"), { order_id: id, order_status: "shipped" }],
      ["GET", "/api/admin/export", () => import("@/app/api/admin/export/route")],
      ["GET", "/api/admin/stats", () => import("@/app/api/admin/stats/route")],
      ["GET", "/api/admin/analytics", () => import("@/app/api/admin/analytics/route")],
      ["GET", "/api/admin/customers", () => import("@/app/api/admin/customers/route")],
      ["GET", "/api/admin/settings", () => import("@/app/api/admin/settings/route")],
      ["GET", "/api/admin/activity", () => import("@/app/api/admin/activity/route")],
      ["POST", "/api/products", () => import("@/app/api/products/route"), { name: "X", category: "Insecticide" }],
      ["POST", "/api/companies", () => import("@/app/api/companies/route"), { name: "X" }],
      ["POST", "/api/banners", () => import("@/app/api/banners/route"), { image_url: "https://x.test/a.png" }],
      ["POST", "/api/dev/reset", () => import("@/app/api/dev/reset/route"), { action: "clear_orders" }],
    ];
    for (const [method, path, load, payload] of endpoints) {
      const mod = await load();
      const handler = mod[method] as unknown as (r: Request, c: unknown) => Promise<Response>;
      const anon = await handler(makeReq(method, path, { body: payload }), ctxFor(id));
      const cust = await handler(makeReq(method, path, { body: payload, cookie: customer.cookie }), ctxFor(id));
      expect([path, anon.status]).toEqual([path, 401]);
      expect([path, cust.status]).toEqual([path, 403]);
    }
  });

  it("hidden products are only listed for admins", async () => {
    await seedCatalog(ctx.sql, { status: "hidden" });
    const products = await import("@/app/api/products/route");
    const asCustomer = await body<unknown[]>(await products.GET(makeReq("GET", "/api/products?include_hidden=true", { cookie: customer.cookie }), undefined));
    const asAdmin = await body<Array<{ status: string }>>(await products.GET(makeReq("GET", "/api/products?include_hidden=true", { cookie: admin.cookie }), undefined));
    expect(asCustomer.every((p) => (p as { status: string }).status !== "hidden")).toBe(true);
    expect(asAdmin.some((p) => p.status === "hidden")).toBe(true);
  });
});

describe("admin order management", () => {
  let orderId: string;

  beforeAll(async () => {
    const c = await seedCatalog(ctx.sql);
    const setup = await import("@/app/api/auth/setup/route");
    const cart = await import("@/app/api/cart/route");
    const create = await import("@/app/api/payment/create-order/route");
    const verify = await import("@/app/api/payment/verify/route");
    await setup.POST(makeReq("POST", "/api/auth/setup", { body: { ...COMPLETE_PROFILE, name: "=HYPERLINK(\"http://evil\")" }, cookie: customer.cookie }), undefined);
    await cart.POST(makeReq("POST", "/api/cart", { body: { product_id: c.productId, variant_id: c.variantB, box_count: 1 }, cookie: customer.cookie }), undefined);
    const p = await body<{ order_id: string; razorpay_order_id: string }>(await create.POST(makeReq("POST", "/api/payment/create-order", { body: { payment_method: "cod" }, cookie: customer.cookie }), undefined));
    await verify.POST(makeReq("POST", "/api/payment/verify", { body: rzp.pay(p.razorpay_order_id), cookie: customer.cookie }), undefined);
    orderId = p.order_id;
  });

  it("lists new paid orders with a 'new' badge and clears it", async () => {
    const route = await import("@/app/api/admin/orders/route");
    const list = await body<{ orders: Array<{ id: string; is_new: boolean }>; counts: { unseen: number } }>(await route.GET(makeReq("GET", "/api/admin/orders", { cookie: admin.cookie }), undefined));
    expect(list.orders.find((o) => o.id === orderId)?.is_new).toBe(true);
    expect(list.counts.unseen).toBeGreaterThanOrEqual(1);
    await route.POST(makeReq("POST", "/api/admin/orders", { body: { ids: [orderId] }, cookie: admin.cookie }), undefined);
    const after = await body<{ orders: Array<{ id: string; is_new: boolean }> }>(await route.GET(makeReq("GET", "/api/admin/orders", { cookie: admin.cookie }), undefined));
    expect(after.orders.find((o) => o.id === orderId)?.is_new).toBe(false);
  });

  it("marks a COD order fully paid after delivery (the old 'Paid' button bug)", async () => {
    const route = await import("@/app/api/admin/orders/route");
    const res = await route.PATCH(makeReq("PATCH", "/api/admin/orders", { body: { order_id: orderId, order_status: "delivered", payment_status: "paid", remaining_payment_method: "upi" }, cookie: admin.cookie }), undefined);
    expect(res.status).toBe(200);
    const [o] = await ctx.sql`select order_status, payment_status, remaining_payment_method from orders where id = ${orderId}`;
    expect(o).toEqual({ order_status: "delivered", payment_status: "paid", remaining_payment_method: "upi" });
    // the old UI value is rejected loudly instead of silently ignored
    const bad = await route.PATCH(makeReq("PATCH", "/api/admin/orders", { body: { order_id: orderId, payment_status: "fully_paid" }, cookie: admin.cookie }), undefined);
    expect(bad.status).toBe(400);
    const log = await ctx.sql`select action from admin_activity_logs where entity_id = ${orderId}`;
    expect(log.length).toBeGreaterThanOrEqual(1);
  });

  it("CSV export neutralises spreadsheet formulas", async () => {
    const route = await import("@/app/api/admin/export/route");
    const res = await route.GET(makeReq("GET", "/api/admin/export", { cookie: admin.cookie }), undefined);
    expect(res.headers.get("content-type")).toContain("text/csv");
    const csv = await res.text();
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).not.toMatch(/(^|,)=HYPERLINK/m);
  });

  it("dashboard and analytics use real numbers", async () => {
    const stats = await body<{ kpis: { orders: number; order_value: number } }>(await (await import("@/app/api/admin/stats/route")).GET(makeReq("GET", "/api/admin/stats", { cookie: admin.cookie }), undefined));
    expect(stats.kpis.orders).toBeGreaterThanOrEqual(1);
    expect(stats.kpis.order_value).toBeGreaterThan(0);
    const a = await (await import("@/app/api/admin/analytics/route")).GET(makeReq("GET", "/api/admin/analytics?range=30", { cookie: admin.cookie }), undefined);
    expect(a.status).toBe(200);
    expect((await body<{ daily: unknown[] }>(a)).daily.length).toBeGreaterThanOrEqual(1);
  });

  it("saving a product without touching stock keeps the stock; the dashboard warns about low and sold-out stock", async () => {
    const c = await seedCatalog(ctx.sql);
    await ctx.sql`update product_variants set stock_boxes = case when id = ${c.variantA} then 4 else 0 end where product_id = ${c.productId}`;
    const route = await import("@/app/api/products/[id]/route");
    const save = (variants: object[]) =>
      route.PUT(makeReq("PUT", `/api/products/${c.productId}`, {
        body: { name: "Knockdown 1L", category: "Insecticide", status: "active", variants },
        cookie: admin.cookie,
      }), ctxFor(c.productId));
    // a customer bought 1 box while the admin had the form open: the form does not send stock, so 3 stays
    await ctx.sql`update product_variants set stock_boxes = 3 where id = ${c.variantA}`;
    expect((await save([
      { id: c.variantA, label: "1 L", unit_price: 510, units_per_box: 10 },
      { id: c.variantB, label: "500 ml", unit_price: 260, units_per_box: 20 },
    ])).status).toBe(200);
    const rows = await ctx.sql`select id, unit_price, stock_boxes from product_variants where product_id = ${c.productId}`;
    expect(rows.find((r) => r.id === c.variantA)?.stock_boxes).toBe(3);
    expect(Number(rows.find((r) => r.id === c.variantA)?.unit_price)).toBe(510);
    expect(rows.find((r) => r.id === c.variantB)?.stock_boxes).toBe(0);

    const stats = await body<{ attention_products: Array<{ id: string; issue: string }> }>(
      await (await import("@/app/api/admin/stats/route")).GET(makeReq("GET", "/api/admin/stats", { cookie: admin.cookie }), undefined)
    );
    expect(stats.attention_products.find((p) => p.id === c.productId)?.issue).toBe("Sold out: 500 ml");

    // the admin types new numbers: 0 -> 12 boxes, and clearing the box turns the limit off
    expect((await save([
      { id: c.variantA, label: "1 L", unit_price: 510, units_per_box: 10, stock_boxes: null },
      { id: c.variantB, label: "500 ml", unit_price: 260, units_per_box: 20, stock_boxes: 12 },
    ])).status).toBe(200);
    const after = await ctx.sql`select id, stock_boxes from product_variants where product_id = ${c.productId}`;
    expect(after.find((r) => r.id === c.variantA)?.stock_boxes).toBeNull();
    expect(after.find((r) => r.id === c.variantB)?.stock_boxes).toBe(12);
  });

  it("settings changes apply to checkout (e.g. COD advance %)", async () => {
    const route = await import("@/app/api/admin/settings/route");
    const res = await route.PUT(makeReq("PUT", "/api/admin/settings", {
      cookie: admin.cookie,
      body: { store_name: "NCK Agro", store_status: "open", cod_enabled: true, cod_advance_percent: 20, min_order_amount: 0, whatsapp_number: "+91 98765 43210" },
    }), undefined);
    expect(res.status).toBe(200);
    expect(await body(res)).toMatchObject({ cod_advance_percent: 20, whatsapp_number: "9876543210" });
    const publicSettings = await body(await (await import("@/app/api/settings/route")).GET(makeReq("GET", "/api/settings"), undefined));
    expect(publicSettings).toMatchObject({ cod_advance_percent: 20 });
    await ctx.sql`update store_settings set cod_advance_percent = 10`;
  });

  it("an admin can grant admin access, which logs the user out everywhere", async () => {
    const someone = await login(outbox);
    const route = await import("@/app/api/admin/customers/[id]/route");
    const res = await route.PATCH(makeReq("PATCH", `/api/admin/customers/${someone.user.id}`, { body: { is_admin: true }, cookie: admin.cookie }), ctxFor(someone.user.id));
    expect(res.status).toBe(200);
    const me = await import("@/app/api/auth/me/route");
    expect(await body(await me.GET(makeReq("GET", "/api/auth/me", { cookie: someone.cookie }), undefined))).toEqual({ user: null });
    const self = await route.PATCH(makeReq("PATCH", `/api/admin/customers/${admin.user.id}`, { body: { is_admin: false }, cookie: admin.cookie }), ctxFor(admin.user.id));
    expect(self.status).toBe(400);
  });
});

describe("uploads", () => {
  it("rejects files that are not really images, whatever their name/type says", async () => {
    const route = await import("@/app/api/upload/route");
    const form = new FormData();
    form.append("file", new File([new TextEncoder().encode("<script>alert(1)</script>")], "logo.png", { type: "image/png" }));
    const { NextRequest } = await import("next/server");
    const res = await route.POST(new NextRequest("http://localhost:3000/api/upload", { method: "POST", body: form, headers: { origin: "http://localhost:3000", cookie: admin.cookie } }), undefined);
    expect(res.status).toBe(400);
    expect((await body(res)).error).toMatch(/JPEG, PNG, WebP or GIF/);
  });
});

describe("admin access script (npm run admin:grant / admin:revoke)", () => {
  const run = async (...args: string[]) => {
    const { execFile } = await import("node:child_process");
    // DATABASE_URL is passed explicitly so the script can only ever reach the test database.
    return new Promise<{ code: number; out: string }>((resolve) =>
      execFile(process.execPath, ["scripts/admin.mjs", ...args], { env: { ...process.env, DATABASE_URL: ctx.url } }, (err, stdout, stderr) =>
        resolve({ code: err ? 1 : 0, out: stdout + stderr })
      )
    );
  };

  it("grants and revokes admin access and ends that user's sessions", async () => {
    const u = await login(outbox);
    const granted = await run("grant", `+91 ${u.phone}`);
    expect(granted.code, granted.out).toBe(0);
    expect(granted.out).not.toContain(u.phone); // number is masked in output
    const [a] = await ctx.sql`select is_admin from users where id = ${u.user.id}`;
    expect(a.is_admin).toBe(true);
    const [{ n }] = await ctx.sql`select count(*)::int as n from sessions where user_id = ${u.user.id}`;
    expect(n).toBe(0); // must log in again to pick up the role

    expect((await run("revoke", u.phone)).code).toBe(0);
    const [b] = await ctx.sql`select is_admin from users where id = ${u.user.id}`;
    expect(b.is_admin).toBe(false);
    expect((await run("grant", "12345")).code).toBe(1);
  });
});
