#!/usr/bin/env node
/**
 * Logical backup of the database (no pg_dump needed).
 *
 *   npm run db:backup                 # uses DATABASE_URL
 *   npm run db:backup -- --url=...    # explicit database
 *
 * Writes backups/<timestamp>/ with:
 *   schema.json   tables, columns, constraints, indexes, RLS policies, grants,
 *                 functions/triggers, storage buckets + policies
 *   data/<table>.json  every row of every table in the public schema
 *   images/       every product, brand and banner photo in use (+ manifest.json)
 *   summary.txt   row counts
 * Options: --out=<folder>  --no-images
 * Restore: npm run db:restore -- --from=backups/<timestamp>   (see scripts/db-restore.mjs)
 *
 * backups/ is git-ignored: it contains customer data. Keep copies somewhere safe.
 */
import nextEnv from "@next/env";
import postgres from "postgres";
import { takeBackup } from "./lib/backup.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
nextEnv.loadEnvConfig(root, true);
const url = process.argv.find((a) => a.startsWith("--url="))?.slice(6) || process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}
const host = new URL(url).hostname;
const local = /^(localhost|127\.0\.0\.1)$/.test(host);
const sql = postgres(url, { prepare: false, max: 1, ssl: local ? false : "require", onnotice: () => {} });

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outArg = process.argv.find((a) => a.startsWith("--out="))?.slice(6);
const outDir = outArg ? path.resolve(outArg) : path.join(root, "backups", stamp);

try {
  const summary = await takeBackup(sql, outDir, { host, images: !process.argv.includes("--no-images") });
  console.log(summary.join("\n"));
  console.log(`\nBackup written to ${path.relative(root, outDir) || outDir}`);
} catch (err) {
  console.error("Backup failed:", err.message);
  process.exitCode = 1;
} finally {
  await sql.end({ timeout: 5 });
}
