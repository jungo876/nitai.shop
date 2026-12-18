import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { createServer, type Server } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import postgres from "postgres";
import { startMigratedDb, MIGRATIONS_DIR } from "./helpers/migrated-db";
import { startTestDb } from "./helpers/test-db";
import { seedCatalog } from "./helpers/seed";
import { applyMigrations } from "../scripts/lib/migrator.mjs";

const run = promisify(execFile);
const ROOT = path.resolve(__dirname, "..");
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

let source: Awaited<ReturnType<typeof startMigratedDb>>;
let target: Awaited<ReturnType<typeof startTestDb>>;
let storage: Server;
let storageUrl = "";
const uploads: Array<{ path: string; bytes: number }> = [];
const dir = mkdtempSync(path.join(tmpdir(), "nck-backup-"));

const script = (name: string, args: string[], env: Record<string, string> = {}) =>
  run(process.execPath, [path.join(ROOT, "scripts", name), ...args], { cwd: ROOT, env: { ...process.env, ...env }, timeout: 60_000 });

beforeAll(async () => {
  // Fake Supabase Storage: serves one photo, records uploads.
  storage = createServer((req, res) => {
    if (req.method === "GET" && req.url?.startsWith("/storage/v1/object/public/product-images/")) {
      res.writeHead(200, { "content-type": "image/png" });
      return res.end(PNG);
    }
    if (req.method === "POST" && req.url?.startsWith("/storage/v1/object/")) {
      let n = 0;
      req.on("data", (c) => (n += c.length));
      req.on("end", () => {
        uploads.push({ path: req.url!.slice("/storage/v1/object/".length), bytes: n });
        res.writeHead(200, { "content-type": "application/json" });
        res.end("{}");
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => storage.listen(0, "127.0.0.1", r));
  storageUrl = `http://127.0.0.1:${(storage.address() as { port: number }).port}`;

  source = await startMigratedDb();
  const c = await seedCatalog(source.sql);
  await source.sql`update products set image_url = ${`${storageUrl}/storage/v1/object/public/product-images/products/2026-12/a.png`} where id = ${c.productId}`;
  await source.sql`update product_variants set stock_boxes = 7 where id = ${c.variantB}`;
  const [u] = await source.sql`insert into users (phone_number, name) values ('9876543210', 'Test') returning id`;
  await source.sql`insert into orders (user_id, total_amount, advance_amount, remaining_amount, payment_status, order_status, payment_method, customer_snapshot, shipping_address)
                   values (${u.id}, 100, 100, 0, 'paid', 'placed', 'prepaid', ${source.sql.json({ name: "Test", shop: "A & B" })}, ${source.sql.json({ city: "Howrah" })})`;
  await source.sql`insert into orders (user_id, total_amount, advance_amount, remaining_amount, payment_status, order_status, payment_method)
                   values (${u.id}, 200, 200, 0, 'paid', 'placed', 'prepaid')`;
  // A list (not an object) inside a JSON column must come back as a list.
  await source.sql`insert into admin_activity_logs (admin_user_id, action, entity_type, metadata)
                   values (${u.id}, 'Test', 'order', ${source.sql.json([{ field: "status" }, "two", 3])})`;

  target = await startTestDb();
  const t = postgres(target.url, { max: 1, prepare: false, onnotice: () => {} });
  await applyMigrations(t, { dir: MIGRATIONS_DIR });
  await t.end();
}, 120_000);

afterAll(async () => {
  await source?.cleanup();
  await target?.stop();
  await new Promise<void>((r) => storage?.close(() => r()));
  rmSync(dir, { recursive: true, force: true });
});

const tablesToCompare = ["companies", "products", "product_variants", "bulk_prices", "users", "orders"];
async function snapshot(url: string) {
  const s = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
  const out: Record<string, unknown[]> = {};
  for (const t of tablesToCompare) out[t] = await s.unsafe(`select * from public.${t} order by 1`);
  await s.end();
  return JSON.parse(JSON.stringify(out));
}

describe("backup and restore", () => {
  it("a backup includes the data and the photos", async () => {
    await script("db-backup.mjs", [`--url=${source.url}`, `--out=${dir}`]);
    expect(JSON.parse(readFileSync(path.join(dir, "data", "orders.json"), "utf8"))).toHaveLength(2);
    expect(readFileSync(path.join(dir, "images", "product-images", "products", "2026-12", "a.png"))).toEqual(PNG);
    expect(JSON.parse(readFileSync(path.join(dir, "images", "manifest.json"), "utf8"))).toHaveLength(1);
  });

  it("without --yes it only shows what it would do", async () => {
    const { stdout } = await script("db-restore.mjs", [`--from=${dir}`, `--url=${target.url}`]);
    expect(stdout).toMatch(/Nothing was changed/);
    expect((await snapshot(target.url)).orders).toHaveLength(0);
  });

  it("restores every row exactly, photos too, and order numbers continue after the restored ones", async () => {
    const { stdout } = await script("db-restore.mjs", [`--from=${dir}`, `--url=${target.url}`, "--yes", "--images"], {
      SUPABASE_URL: storageUrl,
      SUPABASE_SECRET_KEY: "sb_secret_test_only_000000000000",
    });
    expect(stdout).toMatch(/Data restored/);
    expect(await snapshot(target.url)).toEqual(await snapshot(source.url));
    expect(uploads).toEqual([{ path: "product-images/products/2026-12/a.png", bytes: PNG.length }]);

    const t = postgres(target.url, { max: 1, prepare: false, onnotice: () => {} });
    const [u] = await t`select id from users limit 1`;
    const [next] = await t`insert into orders (user_id, total_amount, advance_amount, remaining_amount, payment_status, order_status, payment_method)
                           values (${u.id}, 1, 1, 0, 'pending', 'pending_payment', 'prepaid') returning order_number`;
    const [{ max }] = await t`select max(order_number) as max from orders where id <> (select id from orders order by created_at desc limit 1)`;
    expect(Number(next.order_number)).toBeGreaterThan(Number(max));
    await t.end();
  });

  it("keeps a safety backup of what it replaced", async () => {
    const before = path.join(ROOT, "backups");
    const safety = existsSync(before) ? (await import("node:fs")).readdirSync(before).filter((d) => d.endsWith("-before-restore")) : [];
    expect(safety.length).toBeGreaterThan(0);
    for (const d of safety) {
      const orders = JSON.parse(readFileSync(path.join(before, d, "data", "orders.json"), "utf8"));
      if (orders.length === 0) rmSync(path.join(before, d), { recursive: true, force: true }); // ours (empty practice db): clean up
    }
  });

  it("refuses a database without tables, and changes nothing on error", async () => {
    const empty = await startTestDb();
    await expect(script("db-restore.mjs", [`--from=${dir}`, `--url=${empty.url}`, "--yes"])).rejects.toMatchObject({
      stderr: expect.stringMatching(/npm run db:migrate/),
    });
    await empty.stop();
  });
});
