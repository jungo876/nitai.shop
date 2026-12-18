#!/usr/bin/env node
/**
 * Puts a backup made by `npm run db:backup` back into a database.
 *
 *   npm run db:restore -- --from=backups/<timestamp>                 # shows what would happen, changes nothing
 *   npm run db:restore -- --from=backups/<timestamp> --yes           # really restore (DATABASE_URL)
 *   npm run db:restore -- --from=... --url=postgres://... --yes      # another database, e.g. a practice copy
 *   add --images to also upload the saved photos back to Supabase Storage (needs SUPABASE_URL + SUPABASE_SECRET_KEY)
 *
 * What it does, in this order:
 *  1. Checks the target already has the tables (run `npm run db:migrate` first on a new database).
 *  2. Takes a fresh backup of the target into backups/<time>-before-restore, so a restore can itself be undone.
 *  3. In ONE transaction: empties the tables in the backup and inserts its rows, parents before children,
 *     then moves counters (like order numbers) past the restored rows. Any error = nothing changes.
 *
 * WARNING: everything newer than the backup (orders, customers, edits) is replaced by the backup.
 */
import nextEnv from "@next/env";
import postgres from "postgres";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { takeBackup } from "./lib/backup.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
nextEnv.loadEnvConfig(root, true);
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const flag = (name) => process.argv.includes(`--${name}`);

const from = arg("from") ? path.resolve(arg("from")) : null;
const url = arg("url") || process.env.DATABASE_URL;
if (!from || !existsSync(path.join(from, "data"))) {
  console.error("Give the backup folder: --from=backups/<timestamp> (it must contain data/).");
  process.exit(1);
}
if (!url) {
  console.error("DATABASE_URL is not set (or pass --url=...).");
  process.exit(1);
}
const host = new URL(url).hostname;
const local = /^(localhost|127\.0\.0\.1)$/.test(host);
const sql = postgres(url, { prepare: false, max: 1, ssl: local ? false : "require", onnotice: () => {} });

const quote = (name) => `"${name.replace(/"/g, '""')}"`;

let restored = false;
try {
  const tables = new Set((await sql`select tablename from pg_tables where schemaname = 'public'`).map((r) => r.tablename));
  if (!tables.has("schema_migrations")) throw new Error("The target has no tables yet. Run `npm run db:migrate` on it first.");

  const files = readdirSync(path.join(from, "data")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
  const restore = files.filter((t) => t !== "schema_migrations" && tables.has(t));
  const skipped = files.filter((t) => t !== "schema_migrations" && !tables.has(t));
  const data = Object.fromEntries(restore.map((t) => [t, JSON.parse(readFileSync(path.join(from, "data", `${t}.json`), "utf8"))]));

  // Parents before children (foreign keys).
  const fks = await sql`
    select c.conrelid::regclass::text as child, c.confrelid::regclass::text as parent
    from pg_constraint c where c.contype = 'f' and c.connamespace = 'public'::regnamespace`;
  const strip = (n) => n.replace(/^public\./, "").replace(/"/g, "");
  const order = [];
  const pending = new Set(restore);
  while (pending.size) {
    const ready = [...pending].filter((t) => !fks.some((f) => strip(f.child) === t && strip(f.parent) !== t && pending.has(strip(f.parent))));
    if (!ready.length) throw new Error(`Circular table links: ${[...pending].join(", ")}`);
    for (const t of ready.sort()) (order.push(t), pending.delete(t));
  }

  console.log(`Target database: ${host}`);
  console.log(`Backup: ${path.relative(root, from) || from}`);
  for (const t of order) console.log(`  ${t.padEnd(26)} ${data[t].length} rows`);
  if (skipped.length) console.log(`  (not in the target, skipped: ${skipped.join(", ")})`);
  if (!flag("yes")) {
    console.log("\nNothing was changed. Add --yes to replace the data above. Everything newer than the backup will be lost.");
    process.exit(0);
  }

  const safety = path.join(root, "backups", new Date().toISOString().replace(/[:.]/g, "-") + "-before-restore");
  await takeBackup(sql, safety, { host, images: false });
  console.log(`\nSafety backup of the current data: ${path.relative(root, safety)}`);

  const columns = await sql`
    select table_name, column_name, udt_name, is_identity, identity_generation, column_default
    from information_schema.columns where table_schema = 'public'`;
  const colsOf = (t) => columns.filter((c) => c.table_name === t);

  await sql.begin(async (tx) => {
    await tx.unsafe(`truncate ${order.map((t) => `public.${quote(t)}`).join(", ")} restart identity cascade`);
    for (const t of order) {
      const cols = colsOf(t);
      const rows = data[t];
      if (!rows.length) continue;
      const names = cols.map((c) => c.column_name).filter((n) => n in rows[0]);
      const jsonType = Object.fromEntries(
        cols.filter((c) => c.udt_name === "json" || c.udt_name === "jsonb").map((c) => [c.column_name, c.udt_name])
      );
      const always = cols.some((c) => c.is_identity === "YES" && c.identity_generation === "ALWAYS");
      for (let i = 0; i < rows.length; i += 200) {
        const values = [];
        const tuples = rows.slice(i, i + 200).map((r) =>
          "(" + names.map((n) => {
            const v = r[n];
            if (v === undefined || v === null) {
              values.push(null);
              return `$${values.length}`;
            }
            // JSON goes in as text and Postgres turns it back into JSON, so objects and lists
            // both come back exactly as they were.
            if (jsonType[n]) {
              values.push(JSON.stringify(v));
              return `$${values.length}::text::${jsonType[n]}`;
            }
            values.push(v);
            return `$${values.length}`;
          }).join(", ") + ")"
        );
        await tx.unsafe(
          `insert into public.${quote(t)} (${names.map(quote).join(", ")}) ${always ? "overriding system value " : ""}values ${tuples.join(", ")}`,
          values
        );
      }
    }
    // Counters (order numbers etc.) continue after the restored rows.
    for (const c of columns.filter((c) => order.includes(c.table_name) && (c.is_identity === "YES" || /nextval\(/.test(c.column_default ?? "")))) {
      await tx.unsafe(
        `select setval(pg_get_serial_sequence($1, $2), coalesce((select max(${quote(c.column_name)}) from public.${quote(c.table_name)}), 1),
                (select max(${quote(c.column_name)}) from public.${quote(c.table_name)}) is not null)`,
        [`public.${c.table_name}`, c.column_name]
      );
    }
  });
  console.log("Data restored.");
  restored = true;

  if (flag("images")) {
    const base = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/$/, "");
    const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
    const manifestFile = path.join(from, "images", "manifest.json");
    if (!base || !key) throw new Error("Photos: SUPABASE_URL and SUPABASE_SECRET_KEY are needed in .env.local.");
    if (!existsSync(manifestFile)) throw new Error("This backup has no photos (it was made before photos were included).");
    const headers = key.startsWith("sb_") ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
    let ok = 0;
    for (const img of JSON.parse(readFileSync(manifestFile, "utf8"))) {
      const body = readFileSync(path.join(from, "images", ...img.path.split("/")));
      const res = await fetch(`${base}/storage/v1/object/${img.path.split("/").map(encodeURIComponent).join("/")}`, {
        method: "POST",
        headers: { ...headers, "Content-Type": img.type, "x-upsert": "true", "Cache-Control": "public, max-age=31536000, immutable" },
        body,
      });
      if (res.ok) ok++;
      else console.warn(`  photo ${img.path}: HTTP ${res.status}`);
    }
    console.log(`Photos uploaded: ${ok}`);
  }
} catch (err) {
  console.error(
    restored
      ? `The data WAS restored, but putting the photos back failed: ${err.message} Fix that and run the same command with --images again.`
      : `Restore failed (the database was not changed): ${err.message}`
  );
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
