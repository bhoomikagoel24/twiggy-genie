import {test} from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:net";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {setTimeout as sleep} from "node:timers/promises";

// Actual pg/Express process; loopback socket drops each database connection.
// No real Neon database, provider, credentials or network access is required.
test("real server stays alive and reports unavailable database after socket disconnect", {timeout:25000},async t=>{
  const brokenDb=createServer(socket=>socket.destroy());
  brokenDb.listen(0,"127.0.0.1");await once(brokenDb,"listening");
  t.after(()=>new Promise<void>(r=>brokenDb.close(()=>r())));
  const address=brokenDb.address();assert.ok(address&&typeof address!=="string");
  const reserve=createServer();reserve.listen(0,"127.0.0.1");await once(reserve,"listening");
  const httpAddress=reserve.address();assert.ok(httpAddress&&typeof httpAddress!=="string");
  await new Promise<void>(r=>reserve.close(()=>r()));
  const child=spawn(process.execPath,["--import","tsx","server.ts"],{
    cwd:process.cwd(),env:{...process.env,NODE_ENV:"test",PORT:String(httpAddress.port),
      DATABASE_URL:`postgresql://fixture:fixture@127.0.0.1:${address.port}/fixture?sslmode=disable`,
      GENIE_PROVIDER:"groq",GROQ_API_KEY:"fixture-only",GENIE_MODEL:"fixture-only",
      DB_CONNECT_TIMEOUT_MS:"1000",DB_POOL_MAX:"2",DB_QUERY_TIMEOUT_MS:"15000",
      DB_STATEMENT_TIMEOUT_MS:"10000",DB_LOCK_TIMEOUT_MS:"4000",LOG_HTTP:"0",
      PUBLIC_ORIGIN:"",MCP_ALLOWED_ORIGINS:"",GENIE_INPUT_USD_PER_MILLION:"",GENIE_OUTPUT_USD_PER_MILLION:"",
    },stdio:["ignore","pipe","pipe"],
  });
  let logs="";
  child.stdout.on("data",chunk=>{logs=(logs+String(chunk)).slice(-8000);});
  child.stderr.on("data",chunk=>{logs=(logs+String(chunk)).slice(-8000);});
  t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){const done=once(child,"exit");child.kill();await done;}});
  const origin="http://127.0.0.1:"+httpAddress.port;
  for(let i=0;i<100;i++){
    if(child.exitCode!==null)throw new Error("fixture server stopped");
    if(logs.includes("Twiggy running"))break;
    await sleep(100);
  }
  assert.match(logs,/Twiggy running/);
  let response=await fetch(origin+"/live");
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{status:"ok"});
  response=await fetch(origin+"/health",{signal:AbortSignal.timeout(5000)});
  assert.equal(response.status,503);assert.deepEqual(await response.json(),{status:"unavailable"});
  response=await fetch(origin+"/api/profile",{headers:{Authorization:"Bearer "+"a".repeat(64)},signal:AbortSignal.timeout(5000)});
  assert.equal(response.status,503);
  const payload=await response.json();
  assert.match(payload.error,/Database temporarily unavailable/);
  assert.doesNotMatch(payload.error,/fixture|postgresql|127\.0\.0\.1/);
  response=await fetch(origin+"/live");
  assert.equal(response.status,200);
  assert.match(logs,/db_health_unavailable/);
  assert.doesNotMatch(logs,/postgresql:\/\//);
});
