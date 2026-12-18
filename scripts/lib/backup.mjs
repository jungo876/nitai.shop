/**
 * Shared by db-backup.mjs and db-restore.mjs (which backs up before restoring).
 * Writes <outDir>/schema.json, data/<table>.json, images/ and summary.txt.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const PUBLIC_STORAGE = "/storage/v1/object/public/";

/** Downloads every photo the shop uses (product, brand and banner images) into <outDir>/images. */
async function saveImages(sql, outDir) {
  const urls = new Set();
  const add = (u) => typeof u === "string" && u.includes(PUBLIC_STORAGE) && urls.add(u);
  for (const r of await sql`select image_url as u from products`.catch(() => [])) add(r.u);
  for (const r of await sql`select logo_url as u from companies`.catch(() => [])) add(r.u);
  for (const r of await sql`select image_url as u from homepage_banners`.catch(() => [])) add(r.u);
  const manifest = [];
  let failed = 0;
  for (const url of urls) {
    const objectPath = decodeURIComponent(url.slice(url.indexOf(PUBLIC_STORAGE) + PUBLIC_STORAGE.length)); // bucket/folder/file
    if (objectPath.split("/").some((p) => p === ".." || p === "")) continue;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      const file = path.join(outDir, "images", ...objectPath.split("/"));
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, bytes);
      manifest.push({ url, path: objectPath, type: res.headers.get("content-type") ?? "application/octet-stream", bytes: bytes.length });
    } catch (err) {
      failed++;
      console.warn(`  could not download ${url}: ${err.message}`);
    }
  }
  mkdirSync(path.join(outDir, "images"), { recursive: true });
  writeFileSync(path.join(outDir, "images", "manifest.json"), JSON.stringify(manifest, null, 2));
  return { saved: manifest.length, failed };
}

export async function takeBackup(sql, outDir, { host = "", images = true } = {}) {
  mkdirSync(path.join(outDir, "data"), { recursive: true });
  const tables = (await sql`select tablename from pg_tables where schemaname = 'public' order by 1`).map((r) => r.tablename);
  const schema = {
    host,
    taken_at: new Date().toISOString(),
    server_version: (await sql`show server_version`)[0].server_version,
    columns: await sql`
      select table_name, column_name, data_type, udt_name, is_nullable, column_default, ordinal_position, is_identity
      from information_schema.columns where table_schema = 'public' order by table_name, ordinal_position`,
    constraints: await sql`
      select conrelid::regclass::text as table_name, conname, contype, pg_get_constraintdef(oid) as definition
      from pg_constraint where connamespace = 'public'::regnamespace order by 1, 2`,
    indexes: await sql`select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' order by 1, 2`,
    rls: await sql`
      select c.relname as table_name, c.relrowsecurity as rls_enabled, c.relforcerowsecurity as rls_forced,
             pg_get_userbyid(c.relowner) as owner
      from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by 1`,
    policies: await sql`select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check from pg_policies
                        where schemaname in ('public', 'storage') order by 1, 2, 3`,
    grants: await sql`select table_name, grantee, privilege_type from information_schema.role_table_grants
                      where table_schema = 'public' order by 1, 2, 3`,
    functions: await sql`
      select p.proname as name, pg_get_functiondef(p.oid) as definition
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' order by 1`,
    triggers: await sql`select event_object_table as table_name, trigger_name, action_timing, event_manipulation, action_statement
                        from information_schema.triggers where trigger_schema = 'public' order by 1, 2`,
    storage_buckets: await sql`select id, name, public, file_size_limit, allowed_mime_types from storage.buckets order by 1`.catch(() => []),
  };
  writeFileSync(path.join(outDir, "schema.json"), JSON.stringify(schema, null, 2));

  const summary = [`Backup of ${host} at ${schema.taken_at} (PostgreSQL ${schema.server_version})`, ""];
  for (const t of tables) {
    const rows = await sql.unsafe(`select * from public."${t.replace(/"/g, '""')}"`);
    writeFileSync(path.join(outDir, "data", `${t}.json`), JSON.stringify(rows, null, 2));
    summary.push(`${t.padEnd(28)} ${rows.length} rows`);
  }
  const objects = await sql`select bucket_id, count(*)::int as n from storage.objects group by 1 order by 1`.catch(() => []);
  for (const o of objects) summary.push(`storage:${o.bucket_id.padEnd(20)} ${o.n} files in Supabase Storage`);
  if (images) {
    const img = await saveImages(sql, outDir);
    summary.push(`photos saved                 ${img.saved}${img.failed ? ` (${img.failed} could not be downloaded)` : ""}`);
  }
  writeFileSync(path.join(outDir, "summary.txt"), summary.join("\n") + "\n");
  return summary;
}
