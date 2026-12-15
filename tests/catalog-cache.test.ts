import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { revalidatePath, revalidateTag } from "next/cache";
import { startMigratedDb } from "./helpers/migrated-db";
import { body, makeReq } from "./helpers/http";
import { login, setupOtpOutbox, testPhone } from "./helpers/auth";
import { seedCatalog } from "./helpers/seed";

vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), revalidatePath: vi.fn() }));

let ctx: Awaited<ReturnType<typeof startMigratedDb>>;
let admin: { cookie: string };
let shown: Awaited<ReturnType<typeof seedCatalog>>;
let hidden: Awaited<ReturnType<typeof seedCatalog>>;

const ctxFor = (id: string) => ({ params: Promise.resolve({ id }) });
const load = {
  products: () => import("@/app/api/products/route"),
  product: () => import("@/app/api/products/[id]/route"),
  recommended: () => import("@/app/api/products/recommended/route"),
  companies: () => import("@/app/api/companies/route"),
  company: () => import("@/app/api/companies/[id]/route"),
  banners: () => import("@/app/api/banners/route"),
  banner: () => import("@/app/api/banners/[id]/route"),
  settings: () => import("@/app/api/settings/route"),
  adminSettings: () => import("@/app/api/admin/settings/route"),
};

async function get(name: keyof typeof load, path: string, opts: { cookie?: string; id?: string } = {}) {
  const mod = (await load[name]()) as unknown as { GET: (r: Request, c: unknown) => Promise<Response> };
  return mod.GET(makeReq("GET", path, { cookie: opts.cookie }), ctxFor(opts.id ?? ""));
}

function expectShared(res: Response) {
  expect(res.status).toBe(200);
  expect(res.headers.get("netlify-cdn-cache-control")).toContain("public");
  // Without this, a search could be answered with another search's results.
  expect(res.headers.get("netlify-vary")).toBe("query");
  expect(res.headers.get("netlify-cache-tag")).toBe("catalog");
  expect(res.headers.get("set-cookie")).toBeNull();
}
function expectNotShared(res: Response) {
  expect(res.headers.get("netlify-cdn-cache-control")).toBeNull();
  expect(res.headers.get("cache-control") ?? "no-store").toBe("no-store");
}

beforeAll(async () => {
  const outbox = setupOtpOutbox();
  ctx = await startMigratedDb();
  const phone = testPhone();
  await ctx.sql`insert into users (phone_number, is_admin) values (${phone}, true)`;
  admin = await login(outbox, phone);
  shown = await seedCatalog(ctx.sql);
  hidden = await seedCatalog(ctx.sql, { status: "hidden" });
});
afterAll(async () => { await ctx?.cleanup(); });

describe("shared copies of public shop data", () => {
  it("public lists, products, brands, banners and settings may be shared", async () => {
    expectShared(await get("products", "/api/products?search=knock"));
    expectShared(await get("product", `/api/products/${shown.productId}`, { id: shown.productId }));
    expectShared(await get("recommended", `/api/products/recommended?productId=${shown.productId}`));
    expectShared(await get("companies", "/api/companies"));
    expectShared(await get("company", `/api/companies/${shown.companyId}`, { id: shown.companyId }));
    expectShared(await get("banners", "/api/banners"));
    expectShared(await get("settings", "/api/settings"));
  });

  it("a shared product list never contains hidden products, even when an admin asks for it", async () => {
    const res = await get("products", "/api/products", { cookie: admin.cookie });
    expectShared(res);
    const list = await body<Array<{ id: string }>>(res);
    expect(list.some((p) => p.id === shown.productId)).toBe(true);
    expect(list.some((p) => p.id === hidden.productId)).toBe(false);
  });

  it("admin-only answers and errors are never shared", async () => {
    const hiddenForAdmin = await get("product", `/api/products/${hidden.productId}`, { id: hidden.productId, cookie: admin.cookie });
    expect(hiddenForAdmin.status).toBe(200);
    expectNotShared(hiddenForAdmin);
    const hiddenForVisitor = await get("product", `/api/products/${hidden.productId}`, { id: hidden.productId });
    expect(hiddenForVisitor.status).toBe(404);
    expectNotShared(hiddenForVisitor);

    expectNotShared(await get("products", "/api/products?include_hidden=true", { cookie: admin.cookie }));
    expectNotShared(await get("products", "/api/products?include_hidden=true"));
    expectNotShared(await get("banners", "/api/banners?all=true", { cookie: admin.cookie }));
    expectNotShared(await get("companies", "/api/companies?fresh=true"));
    expectNotShared(await get("adminSettings", "/api/admin/settings", { cookie: admin.cookie }));
    expectNotShared(await get("products", "/api/products?limit=abc"));
  });
});

describe("pages that arrive with the products in them", () => {
  const storefront = () => import("@/server/storefront");

  it("contain the public catalogue and never a hidden product", async () => {
    const { loadHome, loadFirstProducts, loadBrands, loadBrand } = await storefront();
    const home = await loadHome();
    const lists = [home?.products, home?.topProducts, await loadFirstProducts(), (await loadBrand(shown.companyId))?.products];
    for (const list of lists) {
      expect(list?.some((p) => p.id === shown.productId)).toBe(true);
      expect(list?.some((p) => p.id === hidden.productId)).toBe(false);
    }
    expect((await loadBrands())?.find((b) => b.id === shown.companyId)?.product_count).toBe(1);
    expect((await loadBrand(hidden.companyId))?.products).toEqual([]);
  });

  it("an unknown or malformed brand does not exist", async () => {
    const { loadBrand } = await storefront();
    expect(await loadBrand("00000000-0000-4000-8000-000000000000")).toBeNull();
    expect(await loadBrand("not-an-id")).toBeNull();
  });

  it("a build outside Netlify never reads the database", async () => {
    const { loadHome } = await storefront();
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    vi.stubEnv("NETLIFY", "");
    expect(await loadHome()).toBeNull();
    vi.stubEnv("NETLIFY", "true");
    expect(await loadHome()).not.toBeNull();
    vi.unstubAllEnvs();
  });
});

describe("saving in the admin panel clears the shared copies", () => {
  beforeEach(() => { vi.mocked(revalidateTag).mockReset(); vi.mocked(revalidatePath).mockReset(); });

  async function send(method: "POST" | "PUT" | "DELETE", name: keyof typeof load, path: string, payload?: object, id = "") {
    const mod = (await load[name]()) as unknown as Record<string, (r: Request, c: unknown) => Promise<Response>>;
    return mod[method](makeReq(method, path, { cookie: admin.cookie, body: payload }), ctxFor(id));
  }
  function expectCleared() {
    expect(revalidateTag).toHaveBeenCalledExactlyOnceWith("catalog", { expire: 0 });
    expect(vi.mocked(revalidatePath).mock.calls).toEqual([
      ["/"], ["/store"], ["/products"], ["/companies"], ["/contact"], ["/products/[id]", "page"], ["/company/[id]", "page"],
    ]);
    vi.mocked(revalidateTag).mockClear();
    vi.mocked(revalidatePath).mockClear();
  }

  it("brands", async () => {
    const created = await send("POST", "companies", "/api/companies", { name: "Cache Brand" });
    expect(created.status).toBe(201);
    expectCleared();
    const { id } = await body<{ id: string }>(created);
    expect((await send("PUT", "company", `/api/companies/${id}`, { name: "Cache Brand 2" }, id)).status).toBe(200);
    expectCleared();
    expect((await send("DELETE", "company", `/api/companies/${id}`, undefined, id)).status).toBe(200);
    expectCleared();
  });

  it("products", async () => {
    const product = { name: "Cache Product", category: "Insecticide", company_id: shown.companyId, variants: [{ label: "1 L", unit_price: 100, units_per_box: 10, bulk_prices: [] }] };
    const created = await send("POST", "products", "/api/products", product);
    expect([created.status, await created.clone().text()]).toEqual([201, expect.any(String)]);
    expectCleared();
    const { id } = await body<{ id: string }>(created);
    expect((await send("PUT", "product", `/api/products/${id}`, { ...product, name: "Cache Product 2" }, id)).status).toBe(200);
    expectCleared();
    expect((await send("DELETE", "product", `/api/products/${id}`, undefined, id)).status).toBe(200);
    expectCleared();
  });

  it("banners", async () => {
    const banner = { image_url: "https://example.supabase.co/storage/v1/object/public/a.png" };
    const created = await send("POST", "banners", "/api/banners", banner);
    expect([created.status, await created.clone().text()]).toEqual([201, expect.any(String)]);
    expectCleared();
    const { id } = await body<{ id: string }>(created);
    expect((await send("PUT", "banner", `/api/banners/${id}`, { ...banner, title: "New" }, id)).status).toBe(200);
    expectCleared();
    expect((await send("DELETE", "banner", `/api/banners/${id}`, undefined, id)).status).toBe(200);
    expectCleared();
  });

  it("store settings", async () => {
    const res = await send("PUT", "adminSettings", "/api/admin/settings", { store_name: "NCK Agro", store_status: "open", cod_enabled: true, cod_advance_percent: 10, min_order_amount: 0 });
    expect(res.status).toBe(200);
    expectCleared();
  });

  it("a refused change clears nothing, and a failed clear does not fail the save", async () => {
    const mod = await load.companies();
    expect((await mod.POST(makeReq("POST", "/api/companies", { body: { name: "X" } }), undefined)).status).toBe(401);
    expect(revalidateTag).not.toHaveBeenCalled();

    vi.mocked(revalidateTag).mockImplementation(() => { throw new Error("purge failed"); });
    expect((await send("POST", "companies", "/api/companies", { name: "Still saved" })).status).toBe(201);
  });
});
