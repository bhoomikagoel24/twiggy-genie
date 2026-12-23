import pg from "pg";
import { databaseUrl, databasePoolOptions } from "./infrastructure/config";

// Offline unit tests import this module but never open a connection. Runtime
// entrypoints validate DATABASE_URL before accepting traffic or running the seed.
export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ? databaseUrl() : undefined,
  ...databasePoolOptions(),
});
pool.on("error", () => {
  // Idle client errors must not crash the process. Never log DB credentials or SQL.
  console.error(JSON.stringify({ event: "db_idle_client_error" }));
});

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>) {
  const c = await pool.connect();
  let discard = false;
  try {
    await c.query("begin");
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) {
    try { await c.query("rollback"); }
    catch { discard = true; console.error(JSON.stringify({ event: "db_rollback_failed" })); }
    throw e; // retain the original error; do not return a broken client to the pool
  } finally {
    c.release(discard);
  }
}
