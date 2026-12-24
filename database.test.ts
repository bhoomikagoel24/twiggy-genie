import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type pg from "pg";
import { acquireWithRetry, CommitOutcomeUnknown, createDatabaseLogger, createReadinessProbe, databaseFailure, databasePublicError, runTransaction } from "./infrastructure/database";
import { databasePoolOptions, databaseTransactionOptions, databaseUrl } from "./infrastructure/config";
import { pool } from "./db";
import { publicError } from "./api";

const error=(code:string,message="private-fixture-data")=>Object.assign(new Error(message),{code});
const quiet=createDatabaseLogger(()=>{});
const settings={log:quiet,statementTimeoutMs:10000,lockTimeoutMs:4000,idleTransactionTimeoutMs:20000};
function fixture(handler:(sql:string)=>void|Promise<void>=()=>{},failed=()=>false){
  const calls:string[]=[]; const released:boolean[]=[];
  const client={
    query:async(sql:string)=>{calls.push(sql);await handler(sql);return {rows:[]};},
    release:(discard=false)=>released.push(discard),
  } as unknown as pg.PoolClient;
  return {calls,released,options:{...settings,connect:async()=>client,failed}};
}

test("failure categories and public responses preserve credentials and distinguish normal SQL errors",()=>{
  assert.equal(databaseFailure(error("ENOTFOUND")),"dns");
  assert.equal(databaseFailure(error("ECONNRESET")),"network");
  assert.equal(databaseFailure(error("57P01")),"connection");
  assert.equal(databaseFailure(error("53300")),"capacity");
  assert.equal(databaseFailure(error("57014")),"timeout");
  assert.equal(databaseFailure(error("23505")),"unknown");
  assert.equal(databasePublicError(error("23505")),undefined);
  const response=publicError(error("ENOTFOUND"));
  assert.equal(response.status,503);assert.doesNotMatch(response.message,/private-fixture-data|ENOTFOUND/);
});
test("checkout retries exactly once before SQL execution; permanent errors and capacity do not retry",async()=>{
  let calls=0;const waits:number[]=[];
  const result=await acquireWithRetry(async()=>{if(++calls===1)throw error("ECONNRESET");return "client";},quiet,async ms=>{waits.push(ms);},()=>0.5);
  assert.equal(result,"client");assert.equal(calls,2);assert.deepEqual(waits,[300]);
  for(const code of ["ENOTFOUND","28P01","53300","23505"]){
    calls=0;await assert.rejects(acquireWithRetry(async()=>{calls++;throw error(code);},quiet,async()=>{}));
    assert.equal(calls,code==="ENOTFOUND"?2:1);
  }
});
test("successful transaction configures local SQL deadlines, commits once and releases once",async()=>{
  const f=fixture();
  const result=await runTransaction(f.options,async c=>{await c.query("insert fixture");return 123;});
  assert.equal(result,123);
  assert.deepEqual(f.calls.map(q=>q.startsWith("select set_config")?"set local":q),["begin","set local","insert fixture","commit"]);
  assert.deepEqual(f.released,[false]);
});
test("business failure rolls back, preserves original error and releases usable connection",async()=>{
  const f=fixture();const original=new Error("allergy rejected");
  await assert.rejects(runTransaction(f.options,async()=>{throw original;}),e=>e===original);
  assert.equal(f.calls.at(-1),"rollback");assert.deepEqual(f.released,[false]);
});
test("rollback failure destroys connection without masking original error",async()=>{
  const f=fixture(sql=>{if(sql==="rollback")throw error("ECONNRESET");});
  const original=new Error("cart changed");
  await assert.rejects(runTransaction(f.options,async()=>{throw original;}),e=>e===original);
  assert.deepEqual(f.released,[true]);
});
test("failure during BEGIN cannot run a body, rollback or replay",async()=>{
  const f=fixture(sql=>{if(sql==="begin")throw error("ECONNRESET");});
  let body=0;
  await assert.rejects(runTransaction(f.options,async()=>{body++;}));
  assert.equal(body,0);assert.deepEqual(f.calls,["begin"]);assert.deepEqual(f.released,[true]);
});
test("lost query or asynchronous checked-out client error discards the connection before commit",async()=>{
  for(const failure of [error("ECONNRESET"),new Error("Query read timeout")]){
    const f=fixture(sql=>{if(sql==="write")throw failure;});
    await assert.rejects(runTransaction(f.options,c=>c.query("write")));
    assert.equal(f.calls.at(-1),"write");assert.deepEqual(f.released,[true]);
  }
  let dead=false;const f=fixture(()=>{},()=>dead);
  await assert.rejects(runTransaction(f.options,async()=>{dead=true;return "body";}),/Connection terminated/);
  assert.ok(!f.calls.includes("commit"));assert.ok(!f.calls.includes("rollback"));assert.deepEqual(f.released,[true]);
});
test("lost COMMIT acknowledgement never retries, rolls back or claims success",async()=>{
  for(const failure of [error("ECONNRESET"),new Error("Query read timeout"),new Error("connection failed"),error("40003")]){
    const f=fixture(sql=>{if(sql==="commit")throw failure;});
    let writes=0;
    await assert.rejects(runTransaction(f.options,async()=>{writes++;}),e=>e instanceof CommitOutcomeUnknown&&publicError(e).status===503);
    assert.equal(writes,1);assert.equal(f.calls.at(-1),"commit");
    assert.equal(f.calls.filter(q=>q==="commit").length,1);assert.deepEqual(f.released,[true]);
  }
});
test("definite SQL commit rejection retains SQLSTATE and performs rollback",async()=>{
  const duplicate=error("23505");
  const f=fixture(sql=>{if(sql==="commit")throw duplicate;});
  await assert.rejects(runTransaction(f.options,async()=>null),e=>e===duplicate);
  assert.equal(f.calls.at(-1),"rollback");assert.deepEqual(f.released,[false]);
});
test("readiness shares one probe, fails by deadline, recovers after bounded check settles",async()=>{
  let resolve!:()=>void;let calls=0;
  const probe=createReadinessProbe(()=>{calls++;return new Promise<void>(r=>{resolve=r;});},quiet,12,10);
  const first=probe(),second=probe();
  assert.equal(first,second);assert.equal(await first,false);assert.equal(calls,1);
  assert.equal(await probe(),false);assert.equal(calls,1);
  resolve();await new Promise(r=>setTimeout(r,20));
  const next=probe();await Promise.resolve();resolve();
  assert.equal(await next,true);assert.equal(calls,2);
});
test("readiness failure cooldown avoids repeated checkout; successful checks are fresh",async()=>{
  let fail=true;let calls=0;
  const probe=createReadinessProbe(async()=>{calls++;if(fail)throw error("ENOTFOUND");},quiet,100,10);
  assert.equal(await probe(),false);assert.equal(await probe(),false);assert.equal(calls,1);
  fail=false;await new Promise(r=>setTimeout(r,20));
  assert.equal(await probe(),true);assert.equal(await probe(),true);assert.equal(calls,3);
});
test("physical client error listener covers checked-out gaps without releasing a client twice",t=>{
  t.mock.method(console,"warn",()=>{});
  const client=new EventEmitter();
  let releases=0;Object.assign(client,{release:()=>releases++});
  pool.emit("connect",client);
  assert.doesNotThrow(()=>client.emit("error",error("ECONNRESET")));
  assert.doesNotThrow(()=>pool.emit("error",error("ECONNRESET"),client));
  assert.equal(releases,0);
});
test("logging rate limits repeated network faults and never logs secrets",()=>{
  const lines:string[]=[];let now=0;const log=createDatabaseLogger(line=>lines.push(line),()=>now);
  log("db_client_error",error("ECONNRESET"));log("db_client_error",error("ECONNRESET"));
  now=30001;log("db_client_error",error("ECONNRESET"));
  assert.equal(lines.length,2);assert.doesNotMatch(lines.join(),/private-fixture-data/);
  assert.deepEqual(JSON.parse(lines[0]),{event:"db_client_error",kind:"network"});
});
test("pool config uses bounded deadlines, keepalive and connection rotation",()=>{
  const p=databasePoolOptions({});assert.equal(p.query_timeout,15000);assert.equal(p.keepAlive,true);assert.equal(p.maxLifetimeSeconds,300);
  assert.equal(databaseTransactionOptions({}).lockTimeoutMs,4000);
  assert.throws(()=>databaseTransactionOptions({DB_STATEMENT_TIMEOUT_MS:"15000"}),/lock <= statement/);
  assert.throws(()=>databaseTransactionOptions({DB_LOCK_TIMEOUT_MS:"12000"}),/lock <= statement/);
  assert.throws(()=>databasePoolOptions({DB_QUERY_TIMEOUT_MS:"0"}),/DB_QUERY_TIMEOUT_MS/);
  assert.throws(()=>databaseUrl({DATABASE_URL:"postgresql://u:p@db.example.test/db?query_timeout=0"}),/application configuration/);
});
