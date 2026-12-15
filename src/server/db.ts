import "server-only";
import postgres from "postgres";
import { env, requireEnv } from "./env";

/**
 * Server-side Postgres access (Supabase pooler in production, local Postgres in
 * tests). The browser never talks to the database; every query goes through an
 * API route that has already checked who the user is.
 *
 * Usage:
 *   const sql = db();
 *   const rows = await sql`select * from products where id = ${id}`;
 *   await sql.begin(async (tx) => { ... });   // transaction
 */

const toNumber = (x: string) => Number(x);

function create(url: string) {
  const e = env();
  const isLocal = /@(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//.test(url);
  const ssl = e.DATABASE_SSL === "disable" ? false : e.DATABASE_SSL ?? (isLocal ? false : "require");

  return postgres(url, {
    // Supabase's transaction pooler cannot keep named prepared statements.
    prepare: false,
    // Serverless functions each hold a small pool; the pooler multiplexes them.
    // Vercel / Netlify (AWS Lambda) run many small instances, so keep each pool small.
    max: e.DATABASE_POOL_MAX ?? (process.env.VERCEL || process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME ? 3 : 10),
    // One request at a time per connection: never send a second one before the
    // pooler has answered the first. A build once hung with several stacked up.
    max_pipeline: 1,
    idle_timeout: 20,
    connect_timeout: 10,
    ssl,
    onnotice: () => {},
    connection: { application_name: "nck-web" },
    // Money is stored as numeric(12,2) and counts as bigint; both are safe as JS numbers here.
    types: {
      numeric: { to: 1700, from: [1700], serialize: (x: unknown) => String(x), parse: toNumber },
      int8: { to: 20, from: [20], serialize: (x: unknown) => String(x), parse: toNumber },
    },
    // The custom types above only change how values are parsed; expose the plain
    // client type so pool and transactions share one call signature.
  }) as unknown as postgres.Sql;
}

export type Sql = postgres.Sql;
export type Tx = postgres.TransactionSql;
/** Something that can run queries: the pool or an open transaction. */
export type Queryable = Sql | Tx;

const globalForDb = globalThis as unknown as { __nckSql?: Sql; __nckSqlUrl?: string };

export function db(): Sql {
  const url = requireEnv("DATABASE_URL");
  // Re-create if the URL changed (tests switch databases between files).
  if (globalForDb.__nckSql && globalForDb.__nckSqlUrl === url) return globalForDb.__nckSql;
  globalForDb.__nckSql = create(url);
  globalForDb.__nckSqlUrl = url;
  return globalForDb.__nckSql;
}

/** Closes the pool (scripts and tests). */
export async function closeDb() {
  const sql = globalForDb.__nckSql;
  globalForDb.__nckSql = undefined;
  globalForDb.__nckSqlUrl = undefined;
  if (sql) await sql.end({ timeout: 5 });
}

/** Postgres error codes we react to. */
export const PG = {
  uniqueViolation: "23505",
  foreignKeyViolation: "23503",
  checkViolation: "23514",
} as const;

export function pgErrorCode(err: unknown): string | undefined {
  return typeof err === "object" && err !== null && "code" in err ? String((err as { code: unknown }).code) : undefined;
}
