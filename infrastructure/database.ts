import type pg from "pg";
import { setTimeout as sleep } from "node:timers/promises";

const networkCodes = new Set(["ENOTFOUND","EAI_AGAIN","ECONNREFUSED","ECONNRESET","ECONNABORTED","EPIPE","ETIMEDOUT","EHOSTUNREACH","ENETUNREACH"]);
const shutdownCodes = new Set(["57P01","57P02","57P03","40003"]); // statement completion unknown
const sqlTimeoutCodes = new Set(["57014","55P03"]);
function codeOf(error: unknown): string {
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  return typeof code === "string" ? code : "";
}
function messageOf(error: unknown): string { return error instanceof Error ? error.message : ""; }
export type FailureKind = "dns" | "network" | "connection" | "capacity" | "timeout" | "unknown";
export function databaseFailure(error: unknown): FailureKind {
  const code = codeOf(error);
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "dns";
  if (networkCodes.has(code)) return "network";
  if (/^08[A-Z0-9]{3}$/.test(code) || shutdownCodes.has(code)
    || /^(Connection terminated(?: unexpectedly| due to connection timeout)?|Client has encountered a connection error and is not queryable|Client was closed and is not queryable)$/i.test(messageOf(error))) return "connection";
  if (code === "53300" || messageOf(error) === "timeout exceeded when trying to connect") return "capacity";
  if (sqlTimeoutCodes.has(code) || messageOf(error) === "Query read timeout") return "timeout";
  return "unknown";
}
export class CommitOutcomeUnknown extends Error {
  constructor(cause: unknown) { super("Database connection was interrupted while committing. Verify your current cart or order before retrying.", { cause }); this.name = "CommitOutcomeUnknown"; }
}
export function databasePublicError(error: unknown): {status:503;message:string}|undefined {
  if (error instanceof CommitOutcomeUnknown) return {status:503,message:error.message};
  if (databaseFailure(error) !== "unknown") return {status:503,message:"Database temporarily unavailable. Refresh your cart or order before retrying."};
  return undefined;
}

// Do not emit raw error messages, stack traces, connection URLs, SQL or user data.
export function createDatabaseLogger(write:(line:string)=>void = line=>console.warn(line), now=Date.now) {
  const last = new Map<string,number>();
  return (event:"db_idle_client_error"|"db_client_error"|"db_checkout_retry"|"db_rollback_failed"|"db_commit_unknown"|"db_health_unavailable",error:unknown) => {
    const kind=databaseFailure(error);
    const key=event+":"+kind;
    const time=now();
    if(last.has(key)&&time-last.get(key)!<30_000)return;
    last.set(key,time);
    write(JSON.stringify({event,kind}));
  };
}
type Log=ReturnType<typeof createDatabaseLogger>;

// Retry only acquiring a connection. No SQL has started at this point.
// Never replay a transaction, COMMIT, mutation, or an arbitrary query.
export async function acquireWithRetry<T>(connect:()=>Promise<T>,log:Log,delay:(ms:number)=>Promise<unknown>=ms=>sleep(ms),random=Math.random):Promise<T>{
  try { return await connect(); }
  catch(error) {
    if (!["dns","network","connection"].includes(databaseFailure(error))) throw error;
    log("db_checkout_retry",error);
    await delay(200+Math.floor(random()*201));
    return connect();
  }
}

type TxOptions = {
  connect:()=>Promise<pg.PoolClient>;
  failed:(client:pg.PoolClient)=>boolean;
  log:Log;
  statementTimeoutMs:number;
  lockTimeoutMs:number;
  idleTransactionTimeoutMs:number;
};

export async function runTransaction<T>(options:TxOptions,fn:(client:pg.PoolClient)=>Promise<T>):Promise<T>{
  const c=await options.connect();
  let phase:"begin"|"body"|"commit"="begin";
  let discard=false;
  // A dead client or client-side read timeout must not receive more SQL.
  const unusable=(error:unknown)=>options.failed(c) ||
    ["dns","network","connection"].includes(databaseFailure(error)) ||
    messageOf(error)==="Query read timeout";
  try {
    await c.query("begin");
    phase="body";
    // SET LOCAL applies only to this transaction, including with transaction pooling.
    // Values are passed as data; no user-controlled SQL interpolation.
    await c.query("select set_config('statement_timeout',$1,true), set_config('lock_timeout',$2,true), set_config('idle_in_transaction_session_timeout',$3,true)",[
      String(options.statementTimeoutMs),String(options.lockTimeoutMs),String(options.idleTransactionTimeoutMs),
    ]);
    const result=await fn(c);
    if(options.failed(c))throw new Error("Connection terminated unexpectedly");
    phase="commit";
    await c.query("commit");
    return result;
  } catch(error) {
    // A lost COMMIT response is not proof that the database rolled back.
    // A server SQLSTATE (except connection/shutdown errors) is a known rejection.
    if(phase==="commit"&&(unusable(error)||!/^([0-9A-Z]{5})$/.test(codeOf(error)))){
      discard=true;
      options.log("db_commit_unknown",error);
      throw new CommitOutcomeUnknown(error);
    }
    if(phase==="begin"||unusable(error)){
      discard=true;
    } else {
      try{await c.query("rollback");}
      catch(rollbackError){discard=true;options.log("db_rollback_failed",rollbackError);}
    }
    throw error;
  } finally {
    c.release(discard||options.failed(c));
  }
}

// One shared health check per process. A short HTTP deadline does not cancel
// the underlying driver call; it remains tracked until the bounded pool query
// actually settles. No new probe is spawned while it is still outstanding.
export function createReadinessProbe(check:()=>Promise<unknown>,log:Log,deadlineMs=3000,cooldownMs=1500){
  let inFlight:Promise<boolean>|undefined;
  let retryAt=0;
  return ():Promise<boolean>=>{
    if(inFlight)return inFlight;
    if(Date.now()<retryAt)return Promise.resolve(false);
    let timeout:ReturnType<typeof setTimeout>;
    let timedOut=false;
    const deadline=new Promise<boolean>(resolve=>{
      timeout=setTimeout(()=>{
        timedOut=true;retryAt=Date.now()+cooldownMs;
        log("db_health_unavailable",new Error("Query read timeout"));resolve(false);
      },deadlineMs);
    });
    const actual=Promise.resolve().then(check).then(
      ()=>!timedOut,
      error=>{if(!timedOut){retryAt=Date.now()+cooldownMs;log("db_health_unavailable",error);}return false;},
    ).finally(()=>{clearTimeout(timeout);inFlight=undefined;});
    inFlight=Promise.race([actual,deadline]);
    return inFlight;
  };
}
