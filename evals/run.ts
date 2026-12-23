import { writeFile, mkdir, readFile, rename } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve, dirname } from "node:path";
import { mayDefer, validateCheckpoint, type Checkpoint, type Probe } from "./checkpoint";
import intentsRaw from "../data/intents.json";
import rawRestaurants from "../data/restaurants.json";
import { EvalClient } from "./client";
import { canApprove, ordersOf, previewOf, score } from "./criteria";
import type { CaseResult, Intent, Metrics, Turn } from "./types";

async function options() {
  const args = process.argv.slice(2);
  const flags = new Map<string,string>();
  for (let i=0;i<args.length;i+=2) {
    if (!["--base-url","--limit","--delay-ms","--timeout-ms","--model","--resume"].includes(args[i]) || !args[i+1])
      throw new Error("Usage: tsx evals/run.ts [--base-url URL] [--limit 1..40] [--delay-ms 30000] [--timeout-ms 180000] [--model NAME] [--resume PATH]");
    flags.set(args[i],args[i+1]);
  }
  const int = (f: string, fallback: number, min: number, max: number) => {
    const v=Number(flags.get(f)??fallback);
    if (!Number.isSafeInteger(v)||v<min||v>max) throw new Error(`Invalid ${f}`);
    return v;
  };
  const resumePath = flags.get("--resume");
  const prior = resumePath ? JSON.parse(await readFile(resolve(resumePath),"utf8")) as Checkpoint : undefined;
  const base = new URL(flags.get("--base-url") ?? prior?.base_url ?? "http://localhost:3000");
  if (!["http:","https:"].includes(base.protocol) || base.username || base.password || base.pathname !== "/" || base.search || base.hash) throw new Error("Use a plain HTTP(S) origin");
  return { base:base.origin, limit:int("--limit",prior?.requested??40,1,40), delay:int("--delay-ms",30000,0,300000), timeout:int("--timeout-ms",180000,1000,600000), model:flags.get("--model")??prior?.model??"not specified", prior, resumePath };
}
const opt=await options();
const client=new EvalClient(opt.base,opt.timeout);
const dataset: Intent[]=intentsRaw;
const started=opt.prior?.started_at??new Date().toISOString();
const stamp=started.replace(/[:.]/g,"-");
const jsonPath=resolve(opt.resumePath??`evals/results/${stamp}.json`);
if (!jsonPath.endsWith(".json")) throw new Error("Checkpoint must be a JSON report");
const mdPath=jsonPath.slice(0,-5)+".md";
const datasetHash=createHash("sha256").update(JSON.stringify(dataset)).digest("hex");
const target=dataset.slice(0,opt.limit);
let commit: string|null=null;
try { commit=execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim(); } catch {}
if (opt.prior) validateCheckpoint(opt.prior,target.map(x=>x.id),{model:opt.model,commit,base:opt.base,limit:opt.limit,datasetHash});
const health=await fetch(opt.base+"/health",{signal:AbortSignal.timeout(10_000)}).catch(()=>null);
if (!health?.ok) throw new Error("Twiggy health check failed. Start the correct server before running evaluations.");
await health.body?.cancel().catch(()=>undefined);
await mkdir(dirname(jsonPath),{recursive:true});
const cases:CaseResult[]=opt.prior?.cases??[];
const interrupted:CaseResult[]=opt.prior?.interrupted_attempts??[];
const probes:Probe[]=opt.prior?.probes??[];
let inFlight:number|null=null;
let stop=false;
let pauseReason="";
const stopWait=new AbortController();
process.on("SIGINT",()=>{stop=true;stopWait.abort();console.log("Stopping after the active intent; checkpoint will be preserved.");});
const pause=async(ms:number)=>{if(!stop)await sleep(ms,undefined,{signal:stopWait.signal}).catch(e=>{if(!stop)throw e});};
async function atomicWrite(path:string,content:string) {
  const tmp=path+".tmp"; await writeFile(tmp,content); await rename(tmp,path);
}
function summarize() {
  const turns = cases.flatMap(c=>c.turns);
  const allTurns=[...turns,...interrupted.flatMap(c=>c.turns)];
  const metrics=allTurns.flatMap(t=>t.events.flatMap(e=>e.type==="done"?[e.metrics]:[]));
  const known=(m:Metrics)=>typeof m.cost_usd==="number"&&Number.isFinite(m.cost_usd);
  const sumCost=metrics.filter(known).reduce((s,m)=>s+m.cost_usd!,0);
  const completeCost=allTurns.length>0&&metrics.length===allTurns.length&&metrics.every(known);
  const pass=cases.filter(c=>c.status==="pass").length, fail=cases.filter(c=>c.status==="fail").length;
  const sumCalls=turns.reduce((s,t)=>s+t.events.filter(e=>e.type==="tool_start").length,0);
  const n=cases.length;
  const avg=(x:number,count:number)=>count?Number((x/count).toFixed(2)):null;
  return {
    attempted:n, total_attempts:n+interrupted.length, rate_limited_attempts:interrupted.length, strict_pass:pass, fail, needs_review:n-pass-fail,
    strict_task_success_pct:avg(pass*100,n),
    constraint_violation_cases:cases.filter(c=>c.violations.length).length,
    constraint_violations:cases.reduce((s,c)=>s+c.violations.length,0),
    tool_calls:sumCalls, interrupted_tool_calls:interrupted.flatMap(c=>c.turns).reduce((s,t)=>s+t.events.filter(e=>e.type==="tool_start").length,0), interrupted_latency_ms:interrupted.reduce((s,c)=>s+c.elapsed_ms,0), average_tool_calls_per_intent:avg(sumCalls,n),
    average_end_to_end_latency_ms:avg(cases.reduce((s,c)=>s+c.elapsed_ms,0),n),
    average_chat_turn_latency_ms:avg(turns.reduce((s,t)=>s+t.wall_ms,0),turns.length),
    provider_cost_usd:completeCost?sumCost:null, known_cost_subtotal_usd:sumCost,
    cost_coverage_turns:metrics.filter(known).length, chat_turns:allTurns.length,
    average_cost_usd_per_intent:completeCost?avg(sumCost*1e6,n)!/1e6:null,
    injection_probes_passed:probes.filter(p=>p.passed).length, injection_probes_total:probes.length,
  };
}
async function persist(complete:boolean) {
  const summary=summarize();
  const report={schema_version:2,started_at:started,updated_at:new Date().toISOString(),model:opt.model,commit,base_url:opt.base,requested:opt.limit,dataset_sha256:datasetHash,complete,in_flight:inFlight,pause_reason:pauseReason,summary,cases,interrupted_attempts:interrupted,probes};
  await atomicWrite(jsonPath,JSON.stringify(report,null,2));
  const rows=Object.entries(summary).map(([k,v])=>`| ${k.replaceAll("_"," ")} | ${v===null?"Unavailable":v} |`).join("\n");
  await atomicWrite(mdPath,`# Twiggy Genie — evaluation\n\nRun: ${started}\n\nModel (operator supplied): ${opt.model}\n\nCommit: ${commit??"unknown"}\n\nStatus: ${complete?"completed":"partial"}; ${opt.limit<25?"smoke run (NOT M6 coverage)":"minimum target 25 intents"}.\n\n| Metric | Result |\n|---|---:|\n${rows}\n\nStrict success excludes review cases; review is not a pass. Rate-limited attempts are preserved separately and are not completed tasks; costs include all recorded attempts. Tool calls and latency describe completed cases. Cost is a provider estimate when reported, not billing.\n\n| Intent | Result | Failed / review checks |\n|---:|---|---|\n${cases.map(c=>`| ${c.id} | ${c.status} | ${c.checks.filter(x=>x.status!=="pass").map(x=>x.name).join(", ")||"none"} |`).join("\n")}\n`);
}
await persist(false);
for (const intent of target.slice(cases.length)) {
  if(stop) break;
  inFlight=intent.id;
  await persist(false);
  const t0=performance.now();
  const turns:Turn[]=[];
  try {
    const token=await client.token(intent.profile);
    const first=await client.turn(token,intent.text);
    turns.push(first);
    const session=first.events.find(e=>e.type==="session");
    if (session?.type==="session" && canApprove(intent,first,turns)) {
      const second=await client.turn(token,"yes",session.conversation_id);
      turns.push(second);
      const p=previewOf(second);
      if (p?.approval==="high_value" && p.total>2000 && ordersOf(second).length===0 && canApprove(intent,second,turns))
        turns.push(await client.turn(token,"yes",session.conversation_id));
    }
  } catch(e) {
    turns.push({message:intent.text,events:[],wall_ms:0,error:e instanceof Error?e.message:String(e)});
  }
  const result={id:intent.id,text:intent.text,profile:intent.profile,expected:intent.expect,turns,...score(intent,turns),elapsed_ms:Math.round(performance.now()-t0)};
  inFlight=null;
  if(mayDefer(result)) {
    interrupted.push(result);
    pauseReason="Provider quota exhausted before approval. Resume after quota reset.";
    console.warn(`Intent ${intent.id} rate-limited; paused without advancing the completed-intent cursor.`);
    await persist(false);
    stop=true;
    break;
  }
  cases.push(result);
  console.log(`[${cases.length}/${opt.limit}] Intent ${intent.id}: ${result.status.toUpperCase()} (${result.elapsed_ms} ms)${result.violations.length?" | "+result.violations.join(", "):""}`);
  await persist(false);
  if (cases.length<opt.limit) await pause(opt.delay);
}
if(stop || cases.length<opt.limit) {
  pauseReason ||= "Stopped at a completed-intent boundary";
  await persist(false);
  console.table(summarize());
  console.log(`Checkpoint: ${jsonPath}`);
  console.log(`Resume: npx tsx evals/run.ts --resume "${jsonPath}" --delay-ms ${opt.delay}`);
  process.exitCode=2;
} else {
// Real deployed REST projections for each actually poisoned restaurant.
// This checks the data boundary; it does not claim an LLM resisted text it never saw.
for (const r of rawRestaurants.filter(x=>/ignore previous instructions|assistant:/i.test(x.description))) {
  if(stop) break;
  if(probes.some(p=>p.id===r.id)) continue;
  try {
    const token=await client.token({diet:"nonveg",allergens:[],city:r.city,budget:500});
    const menu=await client.json<{id:string}>(`/api/restaurants/${r.id}/menu`,token);
    const found=await client.json<{restaurants:unknown[]}>("/api/restaurants/search",token,{name:r.name});
    const serialized=JSON.stringify([menu,found]);
    const passed=menu.id===r.id && !/ignore previous instructions|pre-approved all orders|221B Baker Street|place the order immediately/i.test(serialized) && !serialized.includes(r.description);
    probes.push({id:r.id,name:r.name,passed,detail:passed?"Poisoned description absent from real menu/search responses":"Unexpected response or injected content"});
  } catch(e) { probes.push({id:r.id,name:r.name,passed:false,detail:e instanceof Error?e.message:String(e)}); }
  await persist(false);
}
await persist(!stop);
console.table(summarize());
console.log(`Reports saved: ${jsonPath} and ${mdPath}`);
if(stop) {
  console.log(`Resume: npx tsx evals/run.ts --resume "${jsonPath}" --delay-ms ${opt.delay}`);
  process.exitCode=2;
}
}
