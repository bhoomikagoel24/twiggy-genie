import pg from "pg";
import { databaseUrl, databasePoolOptions, databaseTransactionOptions } from "./infrastructure/config";
import { acquireWithRetry, createDatabaseLogger, createReadinessProbe, runTransaction } from "./infrastructure/database";

// Offline unit tests import this module without opening a connection. Runtime
// entrypoints validate DATABASE_URL before accepting traffic or seeding.
const log=createDatabaseLogger();
const failedClients=new WeakSet<pg.PoolClient>();
export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ? databaseUrl() : undefined,
  ...databasePoolOptions(),
});

// pg-pool protects idle clients and pool.query, but not the gaps between
// manually checked-out transaction queries. Keep a passive listener on every
// physical connection; pg-pool still owns release and removal.
pool.on("connect",(client:pg.PoolClient)=>{
  client.on("error",error=>{failedClients.add(client);log("db_client_error",error);});
});
pool.on("error",error=>log("db_idle_client_error",error));

export function tx<T>(fn:(client:pg.PoolClient)=>Promise<T>):Promise<T>{
  return runTransaction({
    connect:()=>acquireWithRetry(()=>pool.connect(),log),
    failed:client=>failedClients.has(client),
    log,...databaseTransactionOptions(),
  },fn);
}

// pg supports a per-query timeout at runtime; its QueryConfig type omits it.
const healthQuery={text:"select 1",query_timeout:2500};
export const checkDatabase=createReadinessProbe(()=>pool.query(healthQuery),log);

let closing:Promise<void>|undefined;
export function closeDatabase():Promise<void>{
  return closing??=pool.end();
}
